# @bonobo/ui → Standalone Repo with Module Federation

**Date:** 2026-04-12
**Status:** Design — awaiting implementation plan
**Owner:** Ilya

## Problem

`@bonobo/ui` currently lives as a workspace package in `bonobo-terminal/packages/bonobo-ui/`, published to Verdaccio (`cmbox:4873`). The terminal's `/components` route is a living component catalog, rendering each story by doing `import.meta.glob("../../../packages/bonobo-ui/src/components/*/*.stories.tsx")` directly against workspace source files.

We want two things:

1. **Extract the package into its own repo** at `~/bonobo-ui/`, hosted on Gitea, so it can evolve independently of the terminal and be consumed by other projects without pulling the monorepo.
2. **Keep the `/components` route useful as an always-current preview** — without requiring the terminal to be rebuilt every time a component changes. "Latest" should mean "latest released to Gitea," not "latest committed in this branch."

The glob-against-workspace pattern breaks the moment the package leaves the monorepo. The natural industry-standard answer is **runtime ESM loading via Module Federation**.

## Scope

**In scope**

- Lift `packages/bonobo-ui/` into a new Gitea repo at `gitea.lan/<org>/bonobo-ui`.
- Add a Module Federation build output alongside the existing npm library bundle.
- Release flow via Gitea Actions (runner already live on melmbox).
- Refactor `/components` viewer to consume the federation remote at runtime.
- Version-pinning UX (default "latest", pick any recent tag).
- Local dev loop that serves the federation remote from `localhost:5000`.

**Out of scope**

- Federation for the *rest* of the terminal app. The 44 existing `@bonobo/ui` imports keep using Verdaccio + normal build-time install. Federation only covers the `/components` viewer.
- Standalone public-facing Ladle / Storybook docs site.
- Federated-types auto-generation. The host needs only `ComponentBundle[]` shape; duplicate the handful of types or ship them via a tiny shared package later.
- Plugin-marketplace-style multi-remote composition.

## Architecture

### Repos and artifacts

```
~/bonobo-ui/                          ← new standalone repo
  .gitea/workflows/release.yml        ← CI: triggered on v*.*.* tags
  src/
    components/**/*.{tsx,module.css,stories.tsx}
    federation/
      manifest.ts                     ← federation entry
      manifest.generated.ts           ← codegen'd at build time (gitignored)
  scripts/
    build-federation-manifest.ts      ← walks stories, emits manifest.generated.ts
  vite.config.ts                      ← lib bundle (unchanged)
  vite.federation.config.ts           ← federation bundle
```

**On every tag `v*.*.*`, the Actions job produces three deliverables:**

1. **npm tarball** → `http://cmbox:4873/@bonobo/ui/-/ui-<version>.tgz`. Consumed at *build time* by the terminal and any other consumer. Same as today.
2. **Federation remote bundle** → Gitea release assets at `gitea.lan/<org>/bonobo-ui/releases/download/v<version>/`. One asset per file: `remoteEntry.js`, `assets/*.js`, `assets/*.css`, source-maps. Consumed at *runtime* by the terminal's `/components` viewer.
3. **Git tag** → immutable pointer the viewer uses for version pinning.

Expected federation bundle size: ~800KB–1.5MB gzipped (Mantine, streamdown/shiki/mermaid).

### Module Federation wiring

**Plugin:** `@module-federation/vite` (MF2, Vite 6 compatible). Not the legacy `originjs/vite-plugin-federation`.

**Remote side — `vite.federation.config.ts`:**

```ts
import { federation } from "@module-federation/vite";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "bonobo_ui",
      filename: "remoteEntry.js",
      exposes: {
        "./manifest": "./src/federation/manifest.ts",
        "./styles":   "./src/index.css",
      },
      shared: {
        react:                { singleton: true, requiredVersion: "^19.0.0" },
        "react-dom":          { singleton: true, requiredVersion: "^19.0.0" },
        "@mantine/core":      { singleton: true },
        "@mantine/hooks":     { singleton: true },
        "@tabler/icons-react":{ singleton: true },
      },
    }),
  ],
  base: "./",  // chunks referenced relative to remoteEntry.js's URL
  build: {
    outDir: "dist/federation",
    target: "esnext",
    modulePreload: false,
  },
});
```

**`src/federation/manifest.ts` — the federation entry:**

```ts
import type { ReactNode } from "react";
import { components as generated } from "./manifest.generated";
import packageJson from "../../package.json" with { type: "json" };

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";

export interface ComponentExampleBundle {
  name: string;
  render: () => ReactNode;
  source: string;
}

export interface ComponentBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: ComponentExampleBundle[];
}

export const components: ComponentBundle[] = generated;
export const version: string = packageJson.version;
```

**Codegen — `scripts/build-federation-manifest.ts`:**

Walks `src/components/*/*.stories.tsx`, reads each with `?raw`, uses the existing `splitStorySource` utility, and emits `src/federation/manifest.generated.ts` of the form:

```ts
import * as ChatSidebarStories from "../components/ChatSidebar/ChatSidebar.stories";
// ... one import per component
const ChatSidebarSource = "...raw source string..."; // inlined
// ...

export const components: ComponentBundle[] = [
  {
    slug: "chat-sidebar",
    name: "ChatSidebar",
    category: "Layout",
    description: "Conversation list ...",
    examples: splitSource(ChatSidebarSource)
      .map(chunk => ({ name: chunk.name, source: chunk.source, render: ChatSidebarStories[chunk.name] })),
  },
  // ...
];
```

Metadata (`slug`, `name`, `category`, `description`) comes from a small hand-maintained `src/components/_meta.ts` that replaces today's host-side `COMPONENTS` array. Single source of truth moves into the library where it belongs.

Codegen runs via `prebuild` so every build sees current stories.

**Host side — `bonobo-terminal/src/vite.config.ts`:**

```ts
federation({
  name: "bonobo_terminal_host",
  remotes: {},  // populated at runtime via registerRemotes()
  shared: {
    react:                { singleton: true },
    "react-dom":          { singleton: true },
    "@mantine/core":      { singleton: true },
    "@mantine/hooks":     { singleton: true },
    "@tabler/icons-react":{ singleton: true },
  },
}),
```

**Runtime registration** — remote URL depends on version dropdown, so it can't be static:

```ts
import { init, registerRemotes, loadRemote } from "@module-federation/runtime";

init({ name: "bonobo_terminal_host", remotes: [] });

async function loadManifest(entry: string) {
  registerRemotes([{ name: "bonobo_ui", entry, type: "module" }], { force: true });
  return await loadRemote<typeof import("bonobo_ui/manifest")>("bonobo_ui/manifest");
}
```

Calling with `{ force: true }` on each version change swaps the active remote.

**Sharing rationale:**
- React, ReactDOM, Mantine **must** be singletons — two copies break hooks and context.
- Tabler as singleton is belt-and-suspenders: icons are pure SVG but shared is smaller.
- `streamdown`, `shiki`, `mermaid` stay non-shared: heavy, used by few components, cross-version safe (no React-context surface).

### Version resolution

Pure function in `src/components/viewer/remoteResolver.ts`:

```ts
type Mode = "latest" | { tag: string } | "local";

async function resolveRemoteUrl(mode: Mode): Promise<string> {
  if (mode === "local") {
    return import.meta.env.VITE_BONOBO_UI_LOCAL_URL ?? "http://localhost:5000/remoteEntry.js";
  }
  const base = import.meta.env.VITE_GITEA_BASE ?? "http://gitea.lan";
  const org  = import.meta.env.VITE_BONOBO_UI_ORG ?? "ilya";
  const path = mode === "latest"
    ? `/api/v1/repos/${org}/bonobo-ui/releases/latest`
    : `/api/v1/repos/${org}/bonobo-ui/releases/tags/${mode.tag}`;
  const release = await fetch(`${base}${path}`).then(r => r.json());
  const asset = release.assets.find((a: any) => a.name === "remoteEntry.js");
  if (!asset) throw new Error(`remoteEntry.js missing from release ${release.tag_name}`);
  return asset.browser_download_url;
}
```

Chunks referenced by `remoteEntry.js` resolve relative to its URL because the remote build sets `base: "./"`. So fetching just the one file bootstraps everything.

### Viewer changes

`ComponentsViewer.tsx` gains:

- **Loader:** on mount, `resolveRemoteUrl("latest")` → `loadManifest(url)` → cache module in `useRef`. Loading state uses existing Mantine `Skeleton`. Error state uses existing `ErrorBlock` with "retry" and "switch to last successful version" actions.
- **Version dropdown** in the header: fetches `/api/v1/repos/<org>/bonobo-ui/releases?limit=20` (60s TTL cache), shows `tag_name` + relative timestamp. On change: re-resolve + re-register + re-import + replace state.
- **Dev indicator:** when `VITE_BONOBO_UI_LOCAL=1` at host build time, shows `[local]` pill and disables the dropdown — user is pinned to the local dev remote.
- **LocalStorage persistence:** `bonobo-ui.viewer.version` remembers last selection. Defaults to `"latest"`.

`ViewerSidebar.tsx`, `ComponentPage.tsx`, `ExampleBlock.tsx` stay unchanged — they already take plain objects.

`manifest.ts` (host) shrinks to ~20 lines of typed accessors over the fetched remote module; the current `COMPONENTS` array and `import.meta.glob` calls are deleted.

### Release workflow (`.gitea/workflows/release.yml`)

```yaml
name: release
on:
  push:
    tags: ["v*.*.*"]

jobs:
  release:
    runs-on: melmbox
    steps:
      - uses: actions/checkout@v4
      - name: Install Bun
        run: curl -fsSL https://bun.sh/install | bash && echo "$HOME/.bun/bin" >> $GITHUB_PATH
      - run: bun install --frozen-lockfile
      - run: bun run typecheck
      - run: bun run build              # dist/ lib bundle
      - run: bun run build:federation   # dist/federation/
      - name: Verify tag matches package.json
        run: test "v$(jq -r .version package.json)" = "${GITHUB_REF_NAME}"
      - name: Publish to Verdaccio
        env:
          NPM_CONFIG_USERCONFIG: /tmp/.npmrc
        run: |
          printf "//192.168.100.133:4873/:_authToken=%s\n" "${{ secrets.VERDACCIO_TOKEN }}" > /tmp/.npmrc
          npm publish --registry http://192.168.100.133:4873/
      - name: Upload federation bundle to release
        uses: akkuman/gitea-release-action@v1
        with:
          files: dist/federation/**/*
          token: ${{ secrets.GITEA_TOKEN }}
```

**Secrets required on the Gitea repo:**
- `GITEA_TOKEN` — scope: `write:repository` for release uploads.
- `VERDACCIO_TOKEN` — bonobo publish token (already exists in current workflow).

**Release cadence:** `bun version patch` locally → `git push --follow-tags` → Actions runs → both artifacts live in ~60s.

**Rollback:** bad release → either tag a revert, or users pick the prior tag from the viewer dropdown. Gitea releases are immutable; don't rewrite.

## Migration plan

**Phase 1 — New repo skeleton.** No user-visible change in the terminal.
- `git subtree split --prefix=packages/bonobo-ui HEAD -b bonobo-ui-extract` preserves history.
- Push to fresh `~/bonobo-ui/` → create Gitea repo → push `main`.
- Add federation config, codegen, Actions workflow, secrets.
- Tag `v0.5.0` (first federation-aware release). Verify npm tarball + federation assets fetch correctly.

**Phase 2 — Host-side consumption, feature-flagged.**
- Add `@module-federation/vite` + `@module-federation/runtime` to `src/package.json`.
- Build `remoteResolver.ts`; refactor `ComponentsViewer.tsx` + `manifest.ts`.
- Gate new path behind `VITE_BONOBO_UI_FEDERATION=1`. Flag off → existing `import.meta.glob` still works against the workspace.
- Verify three modes: flag off (current), flag on + remote URL = latest, flag on + `VITE_BONOBO_UI_LOCAL=1` (localhost:5000).

**Phase 3 — Workspace removal.**
- Remove `packages/bonobo-ui` workspace entry and directory.
- Remove the package from root `dev` script.
- `bun install` should resolve `@bonobo/ui` from Verdaccio.
- Remove the feature flag — federation is the only path for `/components`.
- Update `CLAUDE.md` (component library section), auto-memory (`project_bonobo_ui_library.md`).

**Phase 4 — Docs.**
- `~/bonobo-ui/README.md`: local dev, release flow, component contribution guide.
- `bonobo-terminal/docs/component-viewer.md`: "how to point the viewer at a local checkout."

**Rollback per phase:**
- Phase 1 fails → new repo stays, no host changes; revisit once CI is green.
- Phase 2 fails → flag defaults off, old path still serves.
- Phase 3 fails → revert workspace-removal commit; federation path remains available.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| MF version skew silently breaks hooks | Singletons for React/Mantine; strict `requiredVersion` on host side; viewer surface error if load fails and invites rollback to cached version. |
| Gitea unreachable at runtime → viewer broken | Error state offers "retry" + "last cached version" (keep last successful manifest in `localStorage` as a fallback snapshot). |
| CORS on Gitea release assets | Gitea serves `browser_download_url` with permissive headers by default; verify in Phase 1 and document the `ALLOWED_ORIGINS` env setting on the Gitea instance if needed. |
| Federation bundle loads duplicate React in dev HMR | Dev mode uses `VITE_BONOBO_UI_LOCAL`, same shared-scope rules as prod build. Verify a React singleton via `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` count in smoke test. |
| Large bundle on first load | `modulePreload: false` + Mantine shared singleton avoids duplicate download. Baseline target: <1.5MB gzipped. Measured in Phase 1 and re-checked at each major release. |
| Codegen drift between `_meta.ts` and story files | `build-federation-manifest.ts` errors out if a story file has no matching `_meta.ts` entry (or vice versa). Fails build, not runtime. |
| Tag mismatch between `package.json` and git tag | CI step verifies `"v$(jq -r .version package.json)" = GITHUB_REF_NAME`. Fails release if skewed. |

## Open questions (to resolve during implementation)

- **Gitea org/user namespace.** Design assumes `gitea.lan/<org>/bonobo-ui`. Confirm during Phase 1 whether this is `ilya/bonobo-ui` or a separate org.
- **Existing `v0.4.1` in Verdaccio.** Either keep it (first federation release becomes `v0.5.0`) or treat Verdaccio storage as a separate concern (first new tag still publishes, simply overwrites nothing — `@bonobo/ui@0.4.1` stays untouched, new tarball is `@bonobo/ui@0.5.0`). Default: keep.
