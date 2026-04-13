# Component viewer (`/components`)

The `/components` route renders `@bonobo/ui` stories via **Module Federation**
at runtime. Components are fetched from `http://192.168.20.2:3032/m0nkey/bonobo-ui`
release assets through a backend proxy — **not** imported from `node_modules`.

## Modes

| Mode | How to activate | Remote source |
|---|---|---|
| `latest` (default) | no env vars | Gitea `/releases/latest` via `/api/bonobo-ui` proxy |
| pinned tag | version dropdown in the viewer header | Gitea `/releases/tags/<tag>` via proxy |
| local dev | `VITE_BONOBO_UI_LOCAL=1 bun run dev` (host) + `bun run dev:remote` in `~/bonobo-ui/` | `http://localhost:5000/remoteEntry.js` (direct) |

The last non-local selection is persisted to
`localStorage["bonobo-ui.viewer.version"]`.

## Architecture

```
/components (React)
  → resolveRemoteUrl(mode)     — src/components/viewer/remoteResolver.ts
  → fetch /api/bonobo-ui/...   — backend proxy with server-side Gitea PAT
  → loadManifest(url)          — src/components/viewer/remoteLoader.ts
  → @module-federation/runtime registerRemotes + loadRemote
  → dynamic import("bonobo_ui/manifest")
  → ComponentBundle[] { slug, name, category, description, examples[] }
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
| `VITE_BONOBO_UI_LOCAL` | _(unset)_ | `1` → force local dev remote, disable version dropdown |
| `VITE_BONOBO_UI_LOCAL_URL` | `http://localhost:5000/remoteEntry.js` | Override local remote URL |

## Error recovery

If a release is broken, pick a prior tag from the dropdown. The viewer also
caches the last successfully loaded manifest in localStorage
(`bonobo-ui.viewer.manifest-cache:<url>`) and falls back to it with a
`(cached)` suffix on the version badge when the remote is unreachable.

## Minimum supported release

Federation bundles are produced from `v0.5.0` onward. Selecting an earlier
tag shows an error (no `remoteEntry.js` asset).

## Release a new version

In `~/bonobo-ui/`:

```bash
npm version patch    # or minor/major
git push --follow-tags
```

Tag push triggers `.gitea/workflows/release.yml` (melmbox-pinned runner).
The npm tarball lands on Verdaccio and the federation bundle should attach
as release assets. Known issue: the release-upload step currently fails on
token scope — manual upload via `curl` until `WORKFLOW_TOKEN` is fixed.
