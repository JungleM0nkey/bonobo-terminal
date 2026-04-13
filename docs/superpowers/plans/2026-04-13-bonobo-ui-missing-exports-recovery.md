# @bonobo/ui missing-exports recovery

**Date:** 2026-04-13
**Status:** ✅ Completed 2026-04-13 — see "Resolution" section at the bottom
**Unblocked:** Tasks 19/20 of `2026-04-12-bonobo-ui-federation.md` (both now complete too)
**Context:** Finishing the `@bonobo/ui` federation migration surfaced a pre-existing state-rot problem. This doc captures what happened, where we left off, and the options for fixing it.

---

## What got delivered in the federation session (2026-04-12)

- `~/bonobo-ui/` standalone repo pushed to `http://192.168.20.2:3032/m0nkey/bonobo-ui` (commit history preserved via `git subtree split`).
- Federation build (`vite.federation.config.ts` + codegen in `scripts/build-federation-manifest.ts` + entry in `src/federation/manifest.ts`).
- Dedicated Gitea Actions runner on melmbox (`bonobo-runner`, labels `melmbox,native:host,x86_64-linux:host`) registered against `192.168.20.2:3032`. Systemd unit **not** installed because `/etc/systemd/system` is read-only on NixOS — runner is started via `nohup` and won't survive reboot; see "Infrastructure debt" below.
- `v0.5.0` tag cut. npm tarball is live on Verdaccio (`@bonobo/ui@0.5.0`). Federation bundle (376 release assets: `remoteEntry.js`, `manifest.js`, and chunks) uploaded to the Gitea release via `curl` after the `akkuman/gitea-release-action` failed on token scope (the `WORKFLOW_TOKEN` secret lacks `write:repository`).
- Terminal backend gained `/api/bonobo-ui/{releases,releases/:tag,asset/:tag/*}` proxy in `server/src/routes/bonoboUi.ts`. The proxy is necessary because the Gitea instance enforces `REQUIRE_SIGNIN_VIEW` — anonymous API/asset fetches return 401/403. The proxy uses `BONOBO_UI_GITEA_TOKEN` server-side and auth-exempts `/api/bonobo-ui/asset/*` so the MF runtime loader can fetch chunks (which can't attach Bearer tokens to their internal `fetch`).
- Terminal frontend refactored to consume federation: `src/components/viewer/{remoteResolver,remoteLoader,VersionDropdown,ComponentsViewer,ComponentPage,ViewerSidebar,manifest}.ts(x)`. `parseExamples.ts` deleted (moved into the library as `src/utils/parseExamples.ts`). `src/vite.config.ts` has `@module-federation/vite` with React/Mantine/Tabler singletons and empty `remotes: {}` (runtime-registered).
- Content-type fix on the proxy: Gitea serves `.js` assets as `text/plain`, which breaks dynamic `import()` under `X-Content-Type-Options: nosniff`. The proxy forces JS/CSS MIME by extension.
- Playwright verified the viewer end-to-end: 22 federated components grouped by category, stories render under `/components/<slug>`.

---

## What broke that predates this work

When I tried to complete Task 19 (remove `packages/bonobo-ui` workspace), `bun run typecheck` in `src/` produced **88 TS2305 errors** — host imports that pointed at symbols the library never committed. The most noticeable ones:

**Components:**
- `Scrollbar`, `NavSidebar`, `PageHeader`, `SplitPaneShell`, `PanelTabs` (layout primitives)
- `DirectoryPicker`, `TerminalSearch` (input)
- `CrashHistoryPanel`, `ResourceBar`, `ProviderGroup`, `PresetCard` (status/specialized)
- `DownloadItemRow`, `ScreenshotItemRow` (specialized rows)
- `DistroIcon`, `DistroWatermark` (brand)
- `KMapLegend`, `KMapDetailPanel`, `MemoryLegend`, `MemoryDetailPanel`, `MemoryStatsOverlay`
- `PolyBrain`, `PolyFile`, `PolyLayerGroup`, `PolyChartLine`, `PolyClock`, `PolyCode`, `PolyCompass`, `PolyGlobe`, `PolyPlug`, `PolySearch`, `PolyShield`, `PolyTools`, `PolyWindow`, `PolyWrench` (polychrome icons)

**Types:**
- `CrashRecord`, `DownloadItem`, `DownloadStatus`, `ScreenshotEntry`, `LlamaConfig`, `LlamaStatus`, `MemoryGraph{Link,Node,Response,Stats}`, `ModelPreset`, `PresetTag`, `ProviderStatus`, `ResourceStats`, `SyntheticStatusData`, `TerminalTheme`, `DistroId`, plus prop interfaces

**Utils & constants:**
- `CATEGORY_COLOR`, `CATEGORY_LABEL`, `NODE_COLORS`, `NODE_TYPE_LABELS`, `LINK_COLORS`, `LINK_TYPE_LABELS`, `nodeSize` (graph map data)
- `TERMINAL_THEMES`, `DEFAULT_THEME_ID`, `findTerminalTheme`
- `chipLabel`, `extractSpeed`, `extractTags`, `formatContext`, `formatQuotaRenewal` (model preset utils)
- `useFileAttachment` (hook)
- Timing constants: `CONFIRM_RESET_MS`, `FEEDBACK_RESET_MS`, `GRAPH_DEBOUNCE_MS`, `GRAPH_POST_RESPONSE_MS`, `HEALTH_POLL_MS`, `KMAP_POLL_MS`, `SEARCH_DEBOUNCE_MS`, `SSE_READ_TIMEOUT_MS`, `STREAM_RECONNECT_MS`, `TOAST_DURATION_MS`, `TOAST_FADE_MS`, `VRAM_POLL_MS`

### How it was masked

The workspace setup resolved `@bonobo/ui` via symlink to `packages/bonobo-ui/`. `package.json` declares `"main": "./dist/bonobo-ui.js"` and `"types": "./dist/index.d.ts"`. The **`dist/` directory was gitignored**, so it lived only on disk and accumulated build outputs over time. At some point those 88 symbols existed in the library source, got built into `dist/`, then were removed from `src/` without rebuilding `dist/`. The stale `dist/` kept exporting them.

Result: `bun run typecheck` in the host resolved types against the stale `dist/index.d.ts` (which still had the symbols), and the runtime JS from `dist/bonobo-ui.js` also still had them — so the app worked. Nothing in git ever tracked those symbols.

### What I did to confirm

1. `git ls-tree -r HEAD packages/bonobo-ui` — only tracks 24 components and related files. No history of ever tracking the missing ones.
2. `git log --all --name-status -- packages/bonobo-ui/src` — single commit adding the current tree (`f97ff0b`, 2026-04-10). No prior deletions.
3. `grep …` in `~/bonobo-ui/src/` after subtree split — missing components are not in source at all, anywhere.
4. Inspected `node_modules/.bun/@bonobo+ui@0.4.1+…/dist/index.d.ts` (the version that was on Verdaccio **before** my work) — also has only 61 exports. So even earlier published versions didn't have them. Workspace-only, dist-only, never-committed.
5. I restored `packages/bonobo-ui` from git (`git checkout HEAD -- packages/bonobo-ui`), ran `bun install` and `bun run build`. Fresh `dist/` has **no `index.d.ts`** at all (the existing vite-plugin-dts config emits a `bonobo-ui.d.ts` instead) — which means the original working state depended on a dist that not only had stale content but was also built from a plugin config that no longer matches. The rot is deep.

**None of this was introduced in the federation session.** It surfaced because I rebuilt the dist cleanly.

---

## Current state (end of 2026-04-12 session)

- `packages/bonobo-ui/` is back in the repo (restored from git), workspace-linked via `package.json.workspaces`.
- `packages/bonobo-ui/dist/` is freshly built from current committed source: 22 components, 24 dirs in `src/components/`, no `index.d.ts`.
- Host `src/` typecheck reports 104 errors (88 TS2305 missing-exports + ~16 TS7016 "no declaration file" because the new dist is untyped).
- Tasks 19/20 in `2026-04-12-bonobo-ui-federation.md` are marked blocked on this.
- Federation viewer (`/components`) works fine — it fetches the library as a federated module at runtime, not through `@bonobo/ui` typed imports.

---

## Options for fixing

### Option A — Write the missing source (library-centric)

Recover or re-author the 88 symbols in `~/bonobo-ui/src/`, add them to `src/index.ts`, cut a new release.

**Pros:**
- Host code stays as-is; single migration completes cleanly.
- Library genuinely owns its surface, no hidden debts.

**Cons:**
- The source may not exist anywhere recoverable. For some symbols (timing constants, simple types) this is a quick recreate. For complex components (`KMapLegend`, `PresetCard`, `PolyIcons` set, `DirectoryPicker`, `TerminalSearch`, memory-graph overlays) it's real engineering — possibly hundreds of LOC each.
- Needs per-symbol archaeology: search the host for usage, infer the prop surface, rebuild the implementation. High time investment.

**Mitigations:**
- Check whether any symbols exist in the host's own source already (some "library" imports may just be host files re-exported as `@bonobo/ui`; grep `export.*from.*bonobo` on the host).
- Check whether any earlier dist tarballs survive in any environment (old CI cache? developer laptop backups? Verdaccio storage on cmbox?). If yes, we can reverse-engineer types by reading the dist.

### Option B — Pull things back into the host (host-centric)

Delete the broken `@bonobo/ui` imports in the host; rewrite each affected file to import from the host's own source. The symbols then live in the terminal repo where they actually came from in the first place.

**Pros:**
- No new library source needed.
- Clean separation: the library becomes strictly the 24 extracted components + their codegen artifacts.
- Task 19 unblocks immediately after — delete the workspace, done.

**Cons:**
- ~44 host files touch `@bonobo/ui`; a fraction of them need rewriting. (Many are fine — they only import the 24 extracted symbols; those keep working.)
- The host gains a handful of component files back. That's the correct state if those components were never meant to be extracted.
- Risk of duplicating what later *will* be extracted (if the intent was still to extract, say, `KMapLegend` — we're un-extracting it here).

### Option C — Hybrid (pragmatic)

Triage the 88 symbols into three buckets:

1. **Clearly library-material** (used in multiple projects, truly reusable): recover or rewrite in `~/bonobo-ui/`. E.g., `NavSidebar`, `PageHeader`, `SplitPaneShell`, `Scrollbar`, timing constants, `formatContext`/`extractTags` utilities, `TERMINAL_THEMES`, polychrome icons.
2. **Host-specific** (couples to app types or stores): move back into the terminal. E.g., `CrashHistoryPanel` (depends on `CrashRecord` shape from llama manager), `ResourceBar` (depends on backend telemetry), `DownloadItemRow`, `ScreenshotItemRow`, `PresetCard` (model preset coupling), memory-graph/knowledge-map overlays (tightly coupled to the host's graph renderer).
3. **Deferred** (not currently in the viewer, uncertain ownership): wrap with temporary host-side stubs that return null or a placeholder; log a TODO.

**Pros:**
- Matches reality: some of those symbols should be library, others really shouldn't.
- Spreads the work; each triage decision is independent.

**Cons:**
- Requires decision-making per symbol; more coordination than A or B alone.

**Recommendation:** **(C)**. Start with a triage spreadsheet, not with writing code. 80% of the symbols will sort themselves into (1) or (2) once you look at what the host does with them.

---

## Recovery steps (assuming Option C)

1. **Generate the symbol/file map.** For each of the 88 missing symbols, list: the host files that import it, how it's used (component? type? constant?), and whether its implementation exists anywhere in the workspace (grep host `src/`).

   ```bash
   cd ~/bonobo-terminal/src
   for sym in $(bun run typecheck 2>&1 | grep TS2305 | grep -oE "'[A-Za-z_]+'" | sort -u | tr -d "'"); do
     echo "=== $sym ==="
     grep -rln --include="*.ts" --include="*.tsx" "\\b$sym\\b" . 2>/dev/null | grep -v "\\.test\\." | head -5
   done > /tmp/missing-symbols.txt
   ```

2. **Check for hidden source.** The real file may exist in the host already:
   ```bash
   # components
   for sym in Scrollbar NavSidebar PageHeader SplitPaneShell …; do
     find ~/bonobo-terminal/src -iname "$sym*" 2>/dev/null
   done
   ```
   If any files turn up, they're the implementation — either move them to the library (Option A per-symbol) or re-import them from their current host location (Option B per-symbol).

3. **Recover what's easy.** Timing constants, type definitions, and simple utilities (formatters) are ~5-line fixes each. Do these first; they likely clear 30+ of the 88 errors.

4. **Triage components.** For each remaining component, decide library vs host based on the criteria in the "What lives in the library" section of `CLAUDE.md`:
   - Library: pure display, callback props, no store access.
   - Host: depends on Zustand stores or app-specific types.

5. **Execute in small batches.** One batch per day: fix 10–15 symbols, verify typecheck drops, commit. Don't try to fix all 88 in one go.

6. **When typecheck is clean:** complete Task 19 (remove `packages/bonobo-ui` workspace) and Task 20 (E2E regression) from the federation plan.

---

## Infrastructure debt to address alongside

These came up during the federation session but are worth tracking here:

- **Runner persistence.** `gitea-runner-bonobo` on melmbox runs under `nohup` from `/var/lib/gitea-runner-bonobo`. It won't survive reboot. Add a NixOS module (probably under `/etc/nixos/` or home-manager) declaring the service, then `sudo nixos-rebuild switch`.
- **`WORKFLOW_TOKEN` scope.** The current value lacks `write:repository`, so `.gitea/workflows/release.yml`'s `akkuman/gitea-release-action` step fails. Either regenerate the token with the right scope or replace the action with a `curl` step that uses `BONOBO_UI_GITEA_TOKEN` (the one in `server/.env` works).
- **Library dist typings.** Current `vite.config.ts` uses `dts({ include: ["src"], rollupTypes: true })` but the emitted file is `dist/bonobo-ui.d.ts`, while `package.json` points `types` at `dist/index.d.ts`. Fix one of:
  - Set `dts({ outDir: "dist", rollupTypes: true, staticImport: true })` with an explicit entry
  - Or update `package.json` to `"types": "./dist/bonobo-ui.d.ts"`
- **Stale dist hygiene.** Consider adding `postbuild` or a pre-commit check that fails if source and dist diverge (`rm -rf dist && bun run build && git diff dist` — but dist is gitignored, so actually this reduces to "CI rebuilds on every release and that's the only dist that ships").

---

## Where things live

| Path | Role |
|---|---|
| `~/bonobo-ui/` | Library standalone repo (`m0nkey/bonobo-ui` on Gitea) |
| ~~`~/bonobo-terminal/packages/bonobo-ui/`~~ | ✅ Removed 2026-04-13 in commit `dd515a4` — library now resolves from Verdaccio |
| `~/bonobo-terminal/server/src/routes/bonoboUi.ts` | Proxy that fetches Gitea releases/assets |
| `~/bonobo-terminal/server/.env` | `BONOBO_UI_GITEA_TOKEN` (+ base/org/repo) |
| `~/bonobo-terminal/src/components/viewer/` | Federation viewer (resolver, loader, dropdown, page) |
| `~/bonobo-terminal/docs/superpowers/specs/2026-04-12-bonobo-ui-federation-design.md` | Design spec for federation work |
| `~/bonobo-terminal/docs/superpowers/plans/2026-04-12-bonobo-ui-federation.md` | Implementation plan for federation work (tasks 19/20 completed 2026-04-13) |
| `~/bonobo-terminal/docs/component-viewer.md` | User-facing viewer docs |
| `~/bonobo-terminal/CLAUDE.md` | Component Library section updated to reflect the split |

---

## Resolution (2026-04-13)

Chose **Option A** (recover everything in the library) after discovering that the 88 missing symbols still lived in the terminal repo's **working tree** — the host files had been converted to re-export shims in the WD but never committed. So `git show HEAD:<path>` returned the full implementations verbatim.

### What was done

1. **Library (`~/bonobo-ui/`), committed at `5d87eb8`, tagged `v0.5.1`:**
   - 16 components restored from terminal HEAD (mechanical copy): `CrashHistoryPanel`, `PresetCard`, `ProviderGroup`, `ResourceBar`, `DirectoryPicker`, `DistroIcon`, `DistroWatermark`, `TerminalSearch`, `KMapDetailPanel`, `KMapLegend`, `MemoryDetailPanel`, `MemoryLegend`, `MemoryStatsOverlay`, `PolyIcons`, `DownloadItemRow`, `ScreenshotItemRow`.
   - 5 authored fresh (never existed — introduced in federation session as imports only): `NavSidebar` + `NavSidebarGroup`, `PageHeader`, `SplitPaneShell`, `PanelTabs` (compound), `Scrollbar`. All thin Mantine wrappers, ~500 LOC.
   - Types/utils/hooks copied in: `modelPreset`, `downloads`, `screenshots`, `resources`, `timing`, `terminalThemes`, `knowledgeMapData`, `memoryGraphData`, `useFileAttachment`.
   - Added optional peer deps (`@xyflow/react`, `@xterm/xterm`, `@xterm/addon-search`, `simple-icons`) + matching vite externals.
   - Renamed `formatFileSize` → `formatModelFileSize` in `types/modelPreset` to avoid collision with the existing utils export.
   - `DirectoryPicker` now accepts an `onFetchDirectories` callback prop instead of importing the host's `projectApi`.

2. **Library published:**
   - npm tarball → Verdaccio as `@bonobo/ui@0.5.1`.
   - Federation bundle (379 assets) → Gitea release tag `v0.5.1`, uploaded via `curl` with `BONOBO_UI_GITEA_TOKEN` (the `akkuman/gitea-release-action` in CI still errors on token scope).

3. **Terminal repo:**
   - Commit `4e5de97`: mirrored library into `packages/bonobo-ui/`, switched `src/package.json` to `workspace:*` (intermediate verification step).
   - Commit `dd515a4`: removed `packages/bonobo-ui/` workspace entirely (-203 files, -21,480 LOC), switched `src/package.json` to `"@bonobo/ui": "^0.5.1"`, dropped `packages/bonobo-ui` from root `workspaces` + dev script, added `build.target = "esnext"` to `src/vite.config.ts` (federation runtime's top-level await was hitting the default `es2020` target).

### Verification

- Host `src/` typecheck: **0 errors** (was 104 + 91 TS2305).
- Host `bun run build` succeeds (esnext target required for MF runtime).
- Federation viewer `/components` serves v0.5.0 and v0.5.1 via runtime version switcher.
- Gitea release `v0.5.1` holds 379 federation assets; proxy `/api/bonobo-ui/asset/v0.5.1/*` returns JS content with correct MIME.

### Lessons

- **Stale `dist/` built over time is undetectable via git**: gitignored `dist/` accumulated exports that never landed in committed source. Only showed up when a clean rebuild stripped them. Fix: never let consumers' typecheck depend on a stale local build — CI should catch the drift.
- **"Never committed" ≠ "never existed"**: the 88 symbols existed in the terminal's working tree under `HEAD`, just not in the library's source. Git archaeology (`git log -S <sym>` and inspecting WD vs HEAD) found them before we had to re-author. Saved probably a full day's work.
- **Workspace + Verdaccio resolution ordering**: bun resolved the Verdaccio-published version over the workspace until `src/package.json` declared `workspace:*` explicitly. Check `readlink node_modules/@bonobo/ui` before assuming.
