# Viewer live-dev migration (2026-04-13)

The `/components` viewer used to require a second dev server (`bun run dev:remote`
in `~/bonobo-ui/` on `:5000`) plus a codegen step (`manifest.generated.ts`)
to show local changes. That's gone. One `bun run dev` in `bonobo-terminal`
now renders the viewer live from `~/bonobo-ui/src` with HMR.

## What changed

### Problem

Two-repo dev had three friction points:

1. **Two dev servers.** Terminal on `:5173`, bonobo-ui federation remote on `:5000`. If the second wasn't running, the viewer silently served a stale published release (`latest`) instead of local source — masquerading as a "local" session.
2. **Codegen drift.** `manifest.generated.ts` had to be rebuilt (`bun run scripts/build-federation-manifest.ts`) after every story edit, or the viewer rendered stale content. An unrelated missing stories file (`FloatingWindow.stories.tsx`) hard-failed the generator and blocked every other component from refreshing.
3. **Silent stale cache.** Because the viewer falls back to a cached manifest on load failure, the page could look functional while showing pre-refactor Mantine DOM for days. Led to `scrollbar-findings.md` — an investigation that traced a rounded scrollbar back to Mantine `ScrollArea` classes still rendering from a published release.

### Solution

Added a parallel runtime-dynamic manifest for local dev. Federation path for `latest`/`tag` is untouched.

**New file:** `~/bonobo-ui/src/federation/manifest.dynamic.ts`

Uses Vite's `import.meta.glob` to discover every `components/*/*.stories.tsx` at module-evaluation time. No codegen, no filesystem scan at build, no manual regeneration. Adding a story adds it to the viewer on the next HMR cycle.

**New Vite alias** (`bonobo-terminal/src/vite.config.ts`):

```ts
{ find: "@bonobo/ui/federation-manifest",
  replacement: resolve(linkTarget, "src/federation/manifest.dynamic.ts") }
```

Only registered when `@bonobo/ui` is a symlink — safe for production builds (which will refuse to build against the symlink anyway).

**Auto-detected local mode** (same file):

```ts
define: {
  "import.meta.env.VITE_BONOBO_UI_LOCAL": JSON.stringify(isLinked ? "1" : ""),
}
```

No env vars. No opt-in. If the symlink is there, the viewer is in live mode.

**New loader entry point** (`bonobo-terminal/src/components/viewer/remoteLoader.ts`):

`loadManifestByMode(mode, opts)` replaces the old two-step `resolveRemoteUrl` → `loadManifest`. Local mode direct-imports the aliased dynamic manifest; `latest`/`tag` still go through `@module-federation/runtime` + the Gitea proxy + cache. `ComponentsViewer` calls the unified entry point once.

## Dev loop today

```bash
# one-time
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui

# every day
cd ~/bonobo-terminal
bun run dev                    # starts server+client, that's it
```

Edit files under `~/bonobo-ui/src/components/*` — HMR flows through for both normal app imports and the `/components` viewer.

## What still requires the federation path

The prod viewer (accessed via the version dropdown to preview `latest` or any tag) still uses module federation against Gitea release assets. `~/bonobo-ui/` still builds `manifest.generated.ts` via `scripts/build-federation-manifest.ts` as part of `build:federation`, and the release workflow uploads `remoteEntry.js` + chunks as Gitea release assets. Nothing in that pipeline changed.

`bun run dev:remote` in `~/bonobo-ui/` is also preserved as an escape hatch — useful for smoke-testing the published federation bundle against the host without cutting a release. It's no longer on the normal dev path.

## Scrollbar component (the trigger for this work)

Parallel to the workflow migration, `Scrollbar` was finished:

- `src/components/Scrollbar/Scrollbar.tsx` — switched from Mantine `ScrollArea` to a native `div` + `::-webkit-scrollbar`. Variants: `thin` (8px), `regular` (12px), `hidden`.
- `src/components/Scrollbar/scrollbar.css` — square-thumb styles with `light-dark()` adaptive colors and Firefox fallback via `@supports`.
- `src/index.ts` — imports `scrollbar.css` so the styles ship with the library.
- `src/components/_meta.ts` — description refreshed to match the new implementation.

Now visible live at `http://localhost:5173/components/scrollbar` with no extra servers.

## Files touched

**bonobo-ui:**
- `src/federation/manifest.dynamic.ts` (new)
- `src/components/Scrollbar/Scrollbar.tsx` (hidden variant)
- `src/components/_meta.ts` (description)

**bonobo-terminal:**
- `src/vite.config.ts` (alias + auto-define)
- `src/vite-env.d.ts` (ambient module decl)
- `src/components/viewer/remoteLoader.ts` (unified `loadManifestByMode`)
- `src/components/viewer/remoteResolver.ts` (comment-only)
- `src/components/viewer/ComponentsViewer.tsx` (single load call)

## Related docs

- `component-viewer.md` — up-to-date canonical reference for the viewer
- `~/bonobo-ui/scrollbar-findings.md` — investigation log (now resolved; safe to delete)
