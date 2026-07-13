# Release pipeline

Gitea is the source of truth for branches and commit history. Version tags
cut on Gitea trigger Actions that build the Docker image and Linux desktop
packages, then publish publicly to Docker Hub and GitHub Releases. The LAN
desktop updater continues to resolve against Gitea's rolling `latest`
release (`latest.json`).

## Surfaces

| Surface | Role |
|---------|------|
| Gitea `m0nkey/bonobo-terminal` | Git origin, Actions, permanent `vX.Y.Z` release, rolling `latest` + `latest.json` updater feed |
| GitHub `legitm0nkey/bonobo-terminal` | Public tag mirror + Release assets (`.deb` / `.rpm` / AppImage when present) |
| Docker Hub `legitm0nkey/bonobo-terminal` | Runtime image tags `$VERSION` and `:latest` (non-prerelease only) |

Workflows:

- [`.gitea/workflows/ci.yml`](../../.gitea/workflows/ci.yml) — push/PR to `main`: tests + typecheck + docs CI (no publish)
- [`.gitea/workflows/release.yml`](../../.gitea/workflows/release.yml) — tag `v*`: gate → Docker Hub + desktop (Gitea + GitHub)

Scripts:

- [`scripts/publish-docker.sh`](../../scripts/publish-docker.sh)
- [`scripts/publish-release.sh`](../../scripts/publish-release.sh) — Gitea desktop + updater (`SKIP_BUILD=1` for CI reuse)
- [`scripts/publish-github-release.sh`](../../scripts/publish-github-release.sh)
- [`scripts/verify-release-pipeline.sh`](../../scripts/verify-release-pipeline.sh) — local dry checks (no publish)

**Git remotes:** Actions and updater publish target melmbox Gitea
(`http://192.168.30.50:3032`, owner `m0nkey`). Ensure tags that should cut a
release are pushed to that host (add a `melmbox` remote if `origin` still
points at an older Gitea). Public GitHub is write-only from the release job
via `GH_TOKEN`, not from day-to-day `git push`.

## Cut a release

1. Bump version in **all** of:
   - root `package.json`
   - `src-tauri/tauri.conf.json`
   - preferably also `src/package.json`, `server/package.json`, `shared/package.json`, `src-tauri/Cargo.toml`
   The gate job asserts root `package.json` ↔ `tauri.conf.json` ↔ tag `v$VERSION`.
2. Commit on Gitea (`main` or a release branch merged to `main`).
3. Tag and push on Gitea:
   ```bash
   git tag "v$VERSION"
   git push origin "v$VERSION"
   ```
4. Watch Actions on Gitea for `release`. A green run means Docker Hub, Gitea updater, and GitHub Release all succeeded.

Prerelease tags (e.g. `v0.1.1-rc.1`) mark the GitHub release as prerelease and **do not** move Docker Hub `:latest`.

## Repo secrets (Gitea Actions)

| Secret | Purpose |
|--------|---------|
| *(none for Gitea upload)* | Workflow uses built-in `${{ gitea.token }}` (secret name `GITEA_TOKEN` is reserved) |
| `vars.RELEASE_GITEA_HOST` | Optional; script defaults to `http://192.168.30.50:3032` |
| `TAURI_SIGNING_PRIVATE_KEY` | Contents (or path on the runner) of the minisign/Tauri private key |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Optional key password |
| `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` | Hub login + push |
| `GH_TOKEN` | Push tag to GitHub + create/upload Release (`repo` / contents+releases) |

## Runner requirements

- Label: `apehost` (live `apehost-runner` on melmbox Gitea — labels
  `apehost:host`, `native:host`, `x86_64-linux:host`).
- **CI / Docker jobs:** Bun, Docker CLI with push permission.
- **Desktop job:** Debian/Ubuntu-style host that can run `scripts/install-tauri-deps.sh` (WebKitGTK 4.1, etc.), Rust + `cargo tauri`, Bun, `jq`, `curl`, `gh`. NixOS-only runners without those apt packages will fail the desktop job — use a capable Linux builder for releases.

## Manual / local publish

```bash
# Docker only (no push)
PUSH=0 scripts/publish-docker.sh 0.2.0

# Full local desktop → Gitea (builds sidecar + watchdog + tauri)
GITEA_TOKEN=... TAURI_SIGNING_PRIVATE_KEY=~/.tauri/bonobo-terminal.key \
  scripts/publish-release.sh 0.2.0 "notes"

# After a shared build, upload existing bundles without rebuilding
SKIP_BUILD=1 GITEA_TOKEN=... scripts/publish-release.sh 0.2.0 "notes"
GH_TOKEN=... scripts/publish-github-release.sh 0.2.0 "notes"
```

## First-time wire-up checklist

1. Enable Actions on `m0nkey/bonobo-terminal` in Gitea (repo Settings → Actions).
2. Confirm a runner with label `apehost` is online and can run Docker + (for releases) `install-tauri-deps.sh`.
3. Add the secrets listed above.
4. Push this repo’s `.gitea/workflows/` to Gitea `main`; open a trivial PR or push to `main` and confirm `ci` goes green.
5. Dry-run a prerelease: bump to e.g. `0.1.1-rc.1`, commit, tag `v0.1.1-rc.1` on Gitea, confirm `release` publishes Hub + Gitea + GitHub without moving `:latest`.
6. Verify with the commands in **Verify a release** above.

## Verify a release

```bash
docker pull legitm0nkey/bonobo-terminal:$VERSION
# Gitea permanent + rolling updater
curl -fsS "$GITEA_HOST/m0nkey/bonobo-terminal/releases/download/latest/latest.json" | jq .
# GitHub
gh release view "v$VERSION" --repo legitm0nkey/bonobo-terminal
```

Optional smoke: `dpkg -i` the `.deb` in a throwaway VM; `docker compose` against the new image tag.
