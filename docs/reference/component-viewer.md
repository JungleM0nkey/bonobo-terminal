# Component viewer (`/components`)

The `/components` route renders `@bonobo/ui` stories via **Module Federation**
at runtime. Components are fetched from `http://192.168.20.2:3032/m0nkey/bonobo-ui`
release assets through a backend proxy — **not** imported from `node_modules`.

## Build-time vs runtime

`@bonobo/ui` is consumed two different ways. They don't share code paths.

| Path | What | How |
|---|---|---|
| **Build-time** (app UI) | `import { Foo } from "@bonobo/ui"` in regular frontend files | Resolved from Verdaccio (`@bonobo:registry=http://192.168.100.133:4873/`), pinned in `src/package.json` as `"@bonobo/ui": "^0.5.1"`. Tree-shaken into the app bundle. |
| **Runtime** (this viewer) | Federation bundle loaded on demand by `/components` | Fetched from Gitea release assets through the backend proxy; not bundled with the app. Version switcher in the viewer header lets you preview any released tag without redeploying the host. |

**There is no workspace mirror** of the library in this repo. The library
lives in its own repo at `~/bonobo-ui/`, is published to Verdaccio for
build-time use, and its federation bundle is attached to the Gitea release
for runtime viewer use.

## Modes

| Mode | How to activate | Source |
|---|---|---|
| `latest` (default, published mode) | no symlink, no env vars | Gitea `/releases/latest` via `/api/bonobo-ui` proxy |
| pinned tag | version dropdown in the viewer header | Gitea `/releases/tags/<tag>` via proxy |
| `local` (dev mode) | `@bonobo/ui` symlinked into `src/node_modules/` — auto-detected | Direct import of `~/bonobo-ui/src/federation/manifest.dynamic.ts` through the Vite alias. No second dev server. |

`local` mode is activated automatically by `vite.config.ts` when the
`@bonobo/ui` symlink is present (it sets `import.meta.env.VITE_BONOBO_UI_LOCAL=1`
at define time). The version dropdown is disabled in local mode.

The last non-local selection is persisted to
`localStorage["bonobo-ui.viewer.version"]`.

## Architecture

Two paths, selected by `mode` in `loadManifestByMode(mode, opts)` —
`src/components/viewer/remoteLoader.ts`:

**Local (dev, symlinked):**

```
/components (React)
  → loadManifestByMode("local")
  → dynamic import("@bonobo/ui/federation-manifest")
    → Vite alias → ~/bonobo-ui/src/federation/manifest.dynamic.ts
    → import.meta.glob("../components/*/*.stories.tsx", { eager: true })
    → COMPONENT_META × discovered stories
  → ComponentBundle[] { slug, name, category, description, examples[] }
```

The dynamic manifest module runs inside the host Vite, so new stories and
edits propagate through HMR. No codegen (`manifest.generated.ts`), no
second dev server, no manifest cache needed.

**Released (`latest` / pinned tag):**

```
/components (React)
  → loadManifestByMode("latest" | { tag })
  → resolveRemoteUrl()         — src/components/viewer/remoteResolver.ts
  → fetch /api/bonobo-ui/...   — backend proxy with server-side Gitea PAT
  → @module-federation/runtime registerRemotes + loadRemote
  → dynamic import("bonobo_ui/manifest")          — codegen'd at release build time
  → ComponentBundle[]
```

The backend proxy (`server/src/routes/bonoboUi.ts`) exists because the Gitea
instance requires auth for all API access — the browser can't fetch release
assets directly. The proxy uses `BONOBO_UI_GITEA_TOKEN` server-side and
auth-exempts `/api/bonobo-ui/asset/*` so MF's runtime loader can fetch chunks.

## Environment variables

**Server (`server/.env`):**

| Variable | Default | Purpose |
|---|---|---|
| `BONOBO_UI_GITEA_BASE` | `http://192.168.20.2:3032` | Gitea base URL |
| `BONOBO_UI_GITEA_ORG` | `m0nkey` | Org/user that owns the repo |
| `BONOBO_UI_GITEA_REPO` | `bonobo-ui` | Repo name |
| `BONOBO_UI_GITEA_TOKEN` | _(required)_ | PAT with `read:repository` scope; streams releases/assets |

**Frontend (Vite):**

| Variable | Default | Purpose |
|---|---|---|
| `VITE_BONOBO_UI_LOCAL` | auto-set to `"1"` when `@bonobo/ui` is symlinked; otherwise unset | Forces viewer into `local` mode and disables the version dropdown. Normally you don't set this yourself. |
| `VITE_BONOBO_UI_LOCAL_URL` | `http://localhost:5000/remoteEntry.js` | Legacy federation fallback. Only relevant if you're running `bun run dev:remote` in `~/bonobo-ui/` without a symlink. |

## Error recovery

If a release is broken, pick a prior tag from the dropdown. The viewer also
caches the last successfully loaded manifest in localStorage
(`bonobo-ui.viewer.manifest-cache:<url>`) and falls back to it with a
`(cached)` suffix on the version badge when the remote is unreachable.

## Minimum supported release

Federation bundles are produced from `v0.5.0` onward. Selecting an earlier
tag shows an error (no `remoteEntry.js` asset).

**Current latest:** `v0.5.1` (published 2026-04-13) — this is the first release
that contains the full 200+ export surface the host depends on. Earlier tags
(v0.4.1, v0.5.0) only had 24 components in their tarballs and will trigger
type errors if pinned as a build-time dep.

## Release a new version

In `~/bonobo-ui/`:

```bash
# 1. Bump, commit, tag
npm version patch    # or minor/major
git push --follow-tags

# 2. The workflow runs the build; when the Gitea release-upload step
#    fails on token scope, upload assets manually:
cd dist/federation
TOKEN=$(grep BONOBO_UI_GITEA_TOKEN ~/bonobo-terminal/server/.env | cut -d= -f2 | tr -d '"')
REL=$(curl -s -H "Authorization: token $TOKEN" \
  "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-ui/releases/tags/v<TAG>" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")
for f in $(find . -type f); do
  name=$(echo "${f#./}" | sed 's|/|__|g')
  curl -sS -o /dev/null -w "%{http_code}\n" \
    -H "Authorization: token $TOKEN" -X POST \
    "http://192.168.20.2:3032/api/v1/repos/m0nkey/bonobo-ui/releases/$REL/assets?name=$name" \
    -F "attachment=@$f"
done
```

Known pitfall: if the shell's `cd` into `dist/federation` silently fails
(e.g., stale cwd), `find . -type f` sweeps `node_modules/` and uploads
tens of thousands of unrelated files. Verify you're inside
`dist/federation/` (should have ~379 files) before running the upload
loop, and delete + recreate the release if contamination occurs.

After the federation assets are up, bump the host:

```bash
cd ~/bonobo-terminal
# edit src/package.json: "@bonobo/ui": "^<new-version>"
bun install
node node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc \
  --noEmit -p src/tsconfig.json
```

Infrastructure notes:
- `.gitea/workflows/release.yml` uses `akkuman/gitea-release-action` with
  `WORKFLOW_TOKEN`; the secret was regenerated 2026-04-13 with
  `write:repository` scope, so CI should now upload federation assets
  automatically. `BONOBO_UI_GITEA_TOKEN` in `server/.env` remains a
  fallback PAT for manual uploads. Manual upload loop must cd into
  `dist/federation/` explicitly and verify ~379 files before the
  find-based loop — a silent cwd failure once uploaded 42k tabler-icons
  SVGs to the release.
- `gitea-runner-bonobo` on melmbox is a declarative NixOS module in
  `/etc/nixos/configuration.nix` as `services.gitea-actions-runner.instances.bonobo`
  (since 2026-04-13). State lives at `/var/lib/gitea-runner/bonobo` with
  the existing id=2 registration preserved via an ExecStartPre override.
  The legacy `/var/lib/gitea-runner-bonobo/` nohup state directory has
  been removed.
