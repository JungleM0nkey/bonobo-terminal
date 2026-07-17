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
| GitHub `JungleM0nkey/bonobo-terminal` | Public tag mirror + Release assets (`.deb` / `.rpm` / AppImage) + Docker Hub pull section in the release body |
| Docker Hub `legitm0nkey/bonobo-terminal` | Runtime image tags `$VERSION` and `:latest` (non-prerelease only) |

Workflows:

- [`.gitea/workflows/ci.yml`](../../.gitea/workflows/ci.yml) — push/PR to `main`: typecheck hard-gate (+ docs:ci when that script exists); tests report-only (no publish)
- [`.gitea/workflows/release.yml`](../../.gitea/workflows/release.yml) — tag `v*`: gate → Docker Hub + desktop (Gitea + GitHub)

Scripts:

- [`scripts/publish-docker.sh`](../../scripts/publish-docker.sh)
- [`scripts/publish-release.sh`](../../scripts/publish-release.sh) — Gitea desktop + updater (`SKIP_BUILD=1` for CI reuse)
- [`scripts/publish-github-release.sh`](../../scripts/publish-github-release.sh)
- [`scripts/verify-release-pipeline.sh`](../../scripts/verify-release-pipeline.sh) — local dry checks (no publish)

**Git remotes:** Canonical `origin` is melmbox Gitea
(`ssh://git@192.168.30.50:222/m0nkey/bonobo-terminal.git`). An optional
`raidbox` remote may still exist for historical fetches; do not push release
tags there. Public GitHub is write-only from the release job via `GH_TOKEN`.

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
| `VERDACCIO_TOKEN` | Auth for `@bonobo/*` on LAN Verdaccio (`192.168.100.133:4873`) until main fully migrates to public `bonobo-ui-core` |

## Runner requirements

- Label: `apehost` (live `apehost-runner` on melmbox — labels include
  `apehost:host`, `native:host`, `x86_64-linux:host`). Host OS is NixOS.
- **CI / gate:** Bun via [`scripts/ci-ensure-bun.sh`](../../scripts/ci-ensure-bun.sh)
  (no system `unzip` required). Hard gate is server + frontend typecheck.
  `docs:ci` runs when defined in root `package.json`. Full `server` test
  suite still runs but is report-only until green in that environment.
- **Docker job:** `docker` CLI with Hub push permission on the runner.
- **Desktop job:** [`scripts/ci-desktop-build.sh`](../../scripts/ci-desktop-build.sh)
  builds natively on Debian/Ubuntu, or inside a `rust:bookworm` container on
  NixOS (apehost). Apt-only helper: `scripts/install-tauri-deps.sh`.
- **Secrets also include** `VERDACCIO_TOKEN` for `@bonobo/*` on LAN Verdaccio
  until the tree fully uses public `bonobo-ui-core`.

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

1. Enable Actions on `m0nkey/bonobo-terminal` in Gitea.
2. Confirm an `apehost`-labeled runner is online.
3. Add Hub / GitHub / Tauri secrets listed above.
4. Push workflows + `scripts/ci-ensure-bun.sh`; confirm `ci` is green on `main`.
5. Dry-run tag `v0.1.1-rc.1`; confirm Hub + Gitea + GitHub publish.
6. Verify with the commands in **Verify a release** above.

## Verify a release

```bash
docker pull legitm0nkey/bonobo-terminal:$VERSION
# Gitea permanent + rolling updater
curl -fsS "$GITEA_HOST/m0nkey/bonobo-terminal/releases/download/latest/latest.json" | jq .
# GitHub — desktop packages as assets + Docker pull text in the body
gh release view "v$VERSION" --repo JungleM0nkey/bonobo-terminal
gh release view "v$VERSION" --repo JungleM0nkey/bonobo-terminal --json assets,body \
  --jq '{assets:[.assets[].name], has_docker:(.body|test("docker pull"))}'
```

Optional smoke: `dpkg -i` the `.deb` in a throwaway VM; `docker compose` against the new image tag.
