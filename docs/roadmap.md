# bonobo-terminal Roadmap

Consolidated: 2026-04-24

Supersedes the two prior roadmap files:
- `REFACTOR_ROADMAP.md` (dated 2026-04-23, archived at `docs/archive/2026-04-23-refactor-roadmap.md`)
- `docs/dependency-roadmap.md` (merged into this doc, deleted)

Ordering is by **ship-now → ship-later** and within each tier by **value-to-risk ratio**. Phase 0 captures work already in flight this session; Phases 1–10 track the backlog.

## TL;DR

| Phase | Scope | Risk | Effort | Blocks |
|---|---|---|---|---|
| 0 | Ship accumulated library changes + publish `@bonobo/ui 0.7.26` | Low | in-session | — |
| 1 | Structural dependency cleanup (misplaced / duplicate / dead deps) | Low | ~1 hr | — |
| 2 | Patch + minor updates | Low | ~30 min | Phase 1 lockfile |
| 3 | Close `uuid` CVE via mermaid or override | Low–Med | ~30 min | — |
| 4 | Eliminate server `any` type debt (66 sites) | Med | iterative | — |
| 5 | Major upgrades (vite, zod, xterm, TS, panels, stylelint) | High | multi-PR | Phase 4 recommended first |
| 6 | Refactor the 10 monoliths (chatOrchestrator, modelPortal, etc.) | Med–High | multi-PR | — |
| 7 | Mantine decoupling — migrate remaining 10 files + resolve pre-existing TS errors | Med | iterative | — |
| 8 | `api-chart` completion + tracking (untracked experimental scaffold) | Low–Med | ~2 hr | — |
| 9 | Automation (outdated / audit / lint as CI gates) | Low | ~1 hr | After Phase 1–3 stable |
| 10 | Download subsystem unification — single coordinator, groups, live external progress | Med–High | ~29 hr / 4 PRs | Independent of 1–9 |

---

## Phase 0 — Ship this session

**Goal:** Land accumulated design-consistency fixes in `@bonobo/ui` and cut release 0.7.26.

### Included library changes (cumulative since 0.7.25)

- **ResourcesOverlay** — swapped `--mantine-color-gray-0/-2/-dark-4/-default-border` to `--bonobo-surface-card / -elevated / -hover / -color-text / -color-border / -color-dimmed`; severity bar recolored to `--bonobo-color-teal-5 / -yellow-5 / -red-5`
- **Tabs** — `.panel` padding `12px` → `12px 0` (keeps top/bottom, removes L/R so tab bodies flush against the right panel edge)
- **SourcesBlock** — `--cs-*` vars re-sourced from bonobo tokens (`teal-5` accent, `surface-elevated` bg, `color-text`, `surface-hover`); entry separator uses `--bonobo-color-border`
- **StreamingMarkdown — tables** — action bar floats over top-right of the wrapper and fades in on hover; dropdown surface is `--bonobo-surface-elevated` (no more white-in-dark-mode); button styling matches `.codeToolbar` (same hover/focus tokens as code blocks)
- **StreamingMarkdown — inline links** — color swapped to `--bonobo-color-blue-5` (readable over `--bonobo-surface-card` in dark mode)
- **FloatingWindow** — minimize-dock anchor position fix (`MIN_FOOTER_OFFSET * 2` → `MIN_FOOTER_OFFSET`; the minimized window was jumping one offset too high)

### Release steps

1. `cd ~/bonobo-ui && git status` → confirm CSS + `package.json` version bump (0.7.26) are the only changes
2. `git add -A && git commit -m "feat(theme): consolidate bonobo tokens for SourcesBlock, table toolbar, inline links"`
3. `git tag v0.7.26`
4. `git push origin main --follow-tags` (**blocks on user approval — shared Gitea remote**)
5. CI (Gitea Actions `release.yml`) builds federation + publishes to Verdaccio on the melmbox-pinned runner
6. Host: `cd ~/bonobo-terminal/src && bun install` (caret `^0.7.25` already accepts 0.7.26 — no pin change)
7. Smoke test: Resources overlay, Tabs padding, table copy-dropdown, markdown table hover toolbar, inline research URL color, SourcesBlock section

### Validation gate

```bash
cd ~/bonobo-ui && bun run build              # lib bundle
cd ~/bonobo-terminal/src && bun run typecheck
cd ~/bonobo-terminal/src && bun run lint:css
```

---

## Phase 1 — Structural dependency cleanup

**Goal:** Eliminate duplicated, misplaced, and dead dependencies so the workspace graph reflects actual usage.

- [ ] Remove unused CodeMirror packages from `server/package.json`
  - `@codemirror/state`, `@codemirror/view` (zero imports in server)
- [ ] Move misplaced deps from root `package.json` → `src/package.json`
  - `@xterm/addon-ligatures`, `@xterm/addon-search`, `@xterm/addon-unicode11`, `@xterm/addon-webgl`
  - `xterm-addon-image`
  - `shiki`, `simple-icons` (both are `@bonobo/ui` peer deps, belong to the frontend workspace)
- [ ] Remove duplicate `@xyflow/react` from root (keep in `src/`)
- [ ] Remove stale `@bonobo/ui: ^0.7.17` from root `package.json` (src pins `^0.7.25` and resolves correctly)
- [ ] Add `@babel/runtime` to `src/package.json` (explicit peer for `@uiw/react-codemirror`)
- [ ] Delete `dist/logo_no_bg.png~` stale backup
- [ ] Regenerate lockfile: `bun install`

**Validation gate:** `cd src && bun run typecheck && cd ../server && bun test`

---

## Phase 2 — Patch + minor updates

**Goal:** Absorb low-risk version drift in one pass.

### Patch (safe)
- [ ] `@codemirror/view` 6.41.0 → 6.41.1 (server + src)
- [ ] `@module-federation/vite` 1.14.4 → 1.14.5
- [ ] `@tanstack/react-virtual` 3.13.23 → 3.13.24
- [ ] `@types/bun` 1.3.12 → 1.3.13
- [ ] `simple-icons` 16.16.0 → 16.17.0

### Minor (review changelog first)
- [ ] `@xterm/addon-fit` 0.10.0 → 0.11.0
- [ ] `@xterm/addon-web-links` 0.11.0 → 0.12.0
- [ ] `three` 0.183.2 → 0.184.0

```bash
bun update @codemirror/view @tanstack/react-virtual @types/bun simple-icons @module-federation/vite
bun update @xterm/addon-fit @xterm/addon-web-links three
```

**Validation gate:** `cd server && bun test && cd ../src && bun run typecheck && bun run build`

---

## Phase 3 — Security: `uuid` CVE via mermaid

**Goal:** Close `GHSA-w5hq-g745-h8pq` (uuid <14.0.0 buffer bounds).

- [ ] `bun outdated mermaid && bun info mermaid dependencies`
- [ ] If mermaid has cut a release pulling `uuid >=14.0.0`: `bun update mermaid` and verify diagram rendering
- [ ] Else add a Bun override in root `package.json`:
  ```json
  {
    "overrides": { "uuid": "^14.0.0" }
  }
  ```
  Then `bun install` and manually verify mermaid renders
- [ ] Re-run `bun audit` — confirm zero moderate+ findings

**Validation gate:** `bun audit` clean; smoke test on any view rendering mermaid.

---

## Phase 4 — Server `any` type debt

**Goal:** Reduce 66 `: any` / `as any` across 287 server files (~23% exposure). Also resolve the 11 inline `TODO/FIXME` markers.

- [ ] Enumerate sites:
  ```bash
  cd server
  grep -rn ": any\|as any" src --include="*.ts" > /tmp/any-audit.txt
  ```
- [ ] Prioritize by domain (public boundaries first):
  - [ ] `src/config/**` — config schemas
  - [ ] `src/routes/**` — request/response handlers
  - [ ] `src/services/**` — business logic
  - [ ] Remaining utilities
- [ ] Triage inline TODOs: `grep -rn "TODO\|FIXME" src --include="*.ts"` — resolve inline or file an issue
- [ ] Confirm `noImplicitAny` remains enforced via `strict: true`

**Validation gate:** `bun run typecheck` clean per domain pass; no regressions in `bun test`.

---

## Phase 5 — Controlled major upgrades

Each item is its own PR/branch with a dedicated gate. **Do not batch.**

### 5a — zod 3 → 4
- [ ] Inventory `z.` call sites; update schemas per the v4 migration guide
- [ ] **Gate:** full server test suite passes

### 5b — typescript 5.9 → 6.0
- [ ] Fix new diagnostics surfaced by tighter checks (both workspaces)
- [ ] **Gate:** both `typecheck` scripts pass

### 5c — @xterm/xterm 5 → 6
- [ ] Update `src/hooks/useTerminal.ts` + all addon imports
- [ ] **Gate:** manual terminal smoke test (spawn, resize, copy/paste, WebGL, search, links)

### 5d — react-resizable-panels 2 → 4
- [ ] Review `Panel` / `PanelGroup` / `PanelResizeHandle` prop deltas; update call sites
- [ ] **Gate:** visual regression check across all panel layouts

### 5e — vite 6 → 8 (+ @vitejs/plugin-react 4 → 6)
Highest risk. Also bumps `@module-federation/vite`.
- [ ] Update `vite.config.ts`, plugin-react config, module-federation config in lockstep
- [ ] **Gate:** `bun run build` + `bun run test:e2e` green

### 5f — stylelint 16 → 17 (+ stylelint-config-standard → ^40.0.0)
Dev-only, low impact.
- [ ] Upgrade in the same commit
- [ ] **Gate:** `bun run lint:css` passes

---

## Phase 6 — Refactor the 10 monoliths

Pulled from `docs/archive/2026-04-23-refactor-roadmap.md`. Ordering reflects dependency-respecting extraction.

### 6a — ~~`server/src/services/modelPortal.ts` (1,736 lines)~~ — ✅ DONE (2026-04-26, commit `73bb316` + cleanup)
Shipped: 2,146-line monolith → 14-line shim + 15 focused modules under `services/modelPortal/`. Final layout: `events.ts`, `filenames.ts`, `gguf.ts`, `vramFit.ts`, `presets.ts`, `download.ts`, `updates.ts`, `inventory.ts`, `migration.ts`, `index.ts`, plus `hf/{client, failureCounter, search, repo, avatar, token}.ts`. Filenames diverge from the original proposal (e.g. `gguf.ts` not `ggufMetadata.ts`, `download.ts` not `bundleManager.ts`+`verification.ts`, `inventory.ts` not `orphanDetector.ts`) — coupling between bundle Map and finalize justified the merged `download.ts`; orphan detection lives inside the three-pass `reconcileModels` in `inventory.ts`. Public surface preserved verbatim via shim. Suite parity confirmed.

### 6b — `server/src/benchmarks/benchmarkRunner.ts` (1,290 lines)
Split into `benchmarks/{streamingParser, benchmarkOrchestrator, testCases, reportGenerator}.ts`. Key extraction: `streamChat()` (lines 172–400, SSE + XML state machine) → `streamingParser.ts`.

### 6c — `server/src/services/llama/llamaManager.ts` (851 lines)
`HealthMonitor`, `CrashTracker`, `llamaProcessRunner` already extracted. Remaining split: `llama/{swapCoordinator, configBuilder, ollamaSummarizer}.ts`; keep `llamaManager.ts` as a thin orchestrator.

### 6d — `server/src/services/chat/chatOrchestrator.ts` (761 lines)
Split into `chat/{chatOrchestrator, contextCompression, outcomeAnalyzer}.ts`. Primary extraction target: `handlePostRoundOutcome` (lines 241–410) + `isContentTruncated`.

### 6e — `server/src/services/ltxService.ts` (521 lines)
Split into `services/ltx/{ltxService, containerLifecycle, resourceManager, healthPoller, failureTracker}.ts`. `ensureRunning()` (lines 282–401) is the main extraction target.

### 6f — `src/stores/modelsStore.ts` (420 lines)
Pragmatic 3-store split (not 8): `stores/models/{modelsStore, searchStore, downloadStore}.ts` + `index.ts` combined exports.

### 6g — `src/components/chat/ChatInput.tsx` (423 lines)
Split into `chat/{ChatInput, ChatInputField, SlashCommandMenu, FileAttachmentPanel, ModelPickerOverlay, InputToolbar, CharacterStatus}.tsx`.

### 6h — `src/hooks/useChatActions.ts` (276 lines)
Split into `hooks/{useChatActions, useScreenshot, useDebugDump, useSlashCommands}.ts`. Message-send logic stays in `useChat` (too intertwined to extract cleanly).

### 6i — `server/src/services/downloadManager.ts` (421 lines)
Split into `services/{downloadManager, downloadPersistence, downloadValidator, chunkManager}.ts`.

### 6j — `server/src/services/knowledge/knowledgeService.ts` (~400 lines)
Split into `knowledge/{knowledgeService, ingestionPipeline, chunker, vectorStore, indexStore}.ts`. Keep `summaryGenerator` / `deletionCascade` folded in — too small to split.

### Refactor order (respects dependencies)

```
Tier 1 (no deps on other splits)  : 6a modelPortal ✅
Tier 2 (high priority)            : 6b benchmarkRunner, 6c llamaManager
Tier 3 (depends on 6c)            : 6d chatOrchestrator, 6e ltxService
Tier 4 (frontend)                 : 6f modelsStore, 6g ChatInput, 6h useChatActions
Tier 5 (leaves)                   : 6i downloadManager, 6j knowledgeService
```

### Principles

1. Extract, don't rewrite — move code, preserve behavior
2. One concern per file — >3 reasons to change = split
3. Re-export via `index.ts` for backward compatibility
4. Verify existing tests after each extraction
5. Don't oversplit — 3–4 focused modules beats 8 with overhead

---

## Phase 7 — Mantine decoupling

**Goal:** Finish migrating off `@mantine/core` so `@bonobo/ui` becomes the single component source. Tracked in detail at `docs/mantine-migration-status.md` (migration doc kept as authoritative; this phase is the execution plan).

### Remaining files still importing `@mantine/core`

Each of these requires specific Mantine-compatible prop parity (searchable Select, styles prop, etc.) or a compound-component rewrite:

- [ ] `InferenceTuning.tsx` — `NumberInput radius={0}`, `Select` with `searchable`/`allowDeselect`/`renderOption`
- [ ] `GeneralSettingsTab.tsx` — `Select radius={0}`, custom `styles` input block, `allowDeselect={false}`
- [ ] `AgentsPanel.tsx` — `Select` with `searchable`/`allowDeselect={false}`/`renderOption`/`rightSection`/custom `styles`
- [ ] `McpServerSettings.tsx` — `Select` with `label` prop + custom `styles`
- [ ] `ExternalSourceSettings.tsx` — Mantine combobox API
- [ ] `CliToolSettings.tsx` — Mantine combobox API
- [ ] `SettingsDrawer.tsx` — `Drawer` with `lockScroll` + complex `styles`
- [ ] `ProjectDetail.tsx` — compound `Tabs` / `Tab`
- [ ] `ChatInput.tsx` — compound `CopyButton` with render props
- [ ] `AppLayout.tsx` — `AppShell` (entire layout system)

### Pre-existing TypeScript errors (resolve alongside)

- [ ] `ChatMessages.tsx:182` — React ref type mismatch between terminal and bonobo-ui React versions
- [ ] `ProjectCodeEditor.tsx:21` — unused import `IconMinus`
- [ ] `HuggingFaceModels.tsx:184` — `e.target` on `string` type (event handler bug)
- [ ] `InferenceTuning.tsx:198` — `OverrideValues` iteration issue
- [ ] `useChatActions.ts:220-251` — missing `sortOrder` property in `Conversation` / `StoredConversation` types

### Suggested ordering

1. Extend `@bonobo/ui` `Select` with `searchable` + `renderOption` + `rightSection` — unblocks five of the ten files in one library PR
2. Extend `@bonobo/ui` `Drawer` with `lockScroll` — unblocks `SettingsDrawer.tsx`
3. Rewrite `ChatInput.tsx` `CopyButton` render-prop usage as a bonobo-ui primitive (or use `CopyIconButton` directly)
4. Rewrite `AppLayout.tsx` `AppShell` usage — largest task; may need a dedicated `AppShell` primitive in `@bonobo/ui` or a custom layout
5. `ProjectDetail.tsx` — migrate to `@bonobo/ui` `PanelTabs` (already exists in the library)

**Validation gate:** `grep -rn "@mantine/core" src --include="*.tsx"` returns zero hits; `bun run typecheck` is clean in both workspaces.

---

## Phase 8 — `api-chart` completion + tracking

**Goal:** Decide what `api-chart` should be, complete it, and bring it into version control. The scaffold currently lives at `src/components/api-chart/{ApiChart.tsx, ApiChart.module.css}`, is wired into `App.tsx` (routed via `window.location.pathname.startsWith("/api-chart")`), but is **untracked** (not in any commit).

### Current state

- Renders a categorized view of API endpoints grouped by `chat`, `models`, `llama`, `system`, `mcp`, `ssh`, `cli`, `downloads`, `screenshots`, `benchmarks`, `knowledge`, `projects`, `profiles`, `toolbox`, `agents`, `synthetic`, `vpn`, `bonobo_ui`, `media`, `deprecated`, `health`, `conversations`
- Uses `@bonobo/ui` primitives (`CollapsibleSection`, `Badge`, `Box`, poly icons)
- Hardcoded hex colors throughout the `COLOR_MAP` (violates `color-no-hex` lint — would drop out of Phase 9 Pass A if adopted)
- No backend endpoint feeds the chart data — current implementation appears to rely on a static data source (confirm by reading the rest of the file)

### Execution plan

- [ ] Decide scope: developer-facing internal tool vs. production-visible surface
- [ ] Replace hardcoded hex colors with `--bonobo-color-*` tokens (category-aligned: `chat` → pink-5, `models` → violet-5, etc.)
- [ ] Audit endpoint list against current `server/src/routes/*` — stale entries removed, new routes added
- [ ] Decide whether to drive from a static JSON file or a `GET /api/system/api-catalog` endpoint (favors the latter for freshness)
- [ ] `git add src/components/api-chart/` and commit
- [ ] Add a link to the chart from the settings/About surface (so it's discoverable)

**Validation gate:** `bun run typecheck` + `bun run lint:css` clean; route loads without console errors at `/api-chart`.

---

## Phase 9 — Automation

**Goal:** Prevent the current lag from recurring.

- [ ] Monthly `bun outdated` check as CI cron
- [ ] `bun audit` as pre-commit hook or CI gate (would have caught the `uuid` CVE on day one)
- [ ] Drive `bun run lint:css` from warn → error over two passes:
  - Pass A: migrate 41 `color-no-hex` warnings to `--bonobo-color-*` tokens
  - Pass B: audit 17 `declaration-no-important` warnings (mostly `KMapNode`, `ProfilesModal`, `SpeedTestModal`) — remove or add scoped suppressions
- [ ] Document version-update policy in `AGENTS.md`:
  > Patch/minor PRs land on the first Monday of each month. Major upgrades are planned quarterly with a dedicated branch and test gate per package.

---

## Phase 10 — Download subsystem unification

**Goal:** Collapse every download codepath (managed HTTP, HF model bundles, yt-dlp, gallery-dl, ik_llama updater, `download_file` LLM tool) into a single `DownloadCoordinator` with first-class group abstraction, live external-source progress, and one SSE stream feeding the Downloads tab. Retire the parallel `Bundle` state machine in `services/modelPortal/download.ts` and the off-channel `ikLlamaUpdater` EventEmitter, so the Downloads tab reflects every byte moving across the wire.

**Spec:** `docs/superpowers/specs/2026-04-26-download-subsystem-unification-design.md`
**Plan:** `docs/superpowers/plans/2026-04-26-download-subsystem-unification.md`

### Why now

- ikLlama binary updates download invisibly to the UI — `services/llama/updater/download.ts` calls `fetch` directly, never registers in `downloadManager`.
- yt-dlp + gallery-dl batch-register only after exit; cancellation orphans `*.part` files.
- `services/modelPortal/download.ts` (430 LOC) co-owns a `Bundle` state machine that duplicates `downloadManager` persistence, plus a 75-line update-handler in `routes/models.ts:50–123` that reaches across modules to gate finalization.
- Throttle constants (500/1000/2000 ms) and retry policies diverge per call site.
- `download_file` tool reimplements wait-for-complete in 90 lines that should be a single `await coord.waitForCompletion(id, opts)`.

### Phasing (each landed as its own PR)

| Sub-phase | Scope | Risk | Effort |
|---|---|---|---|
| 10a — Foundation | Throttle/retry/auth utilities + coordinator skeleton + `downloadManager` shim | Low | ~3 h |
| 10b — Managed transports | Extract EasyDL transport, add fetch-stream transport, `waitForCompletion`, migrate `download_file` | Low | ~5 h |
| 10c — Groups + Bundle retirement | `DownloadGroup` + post-processors, migrate HF model downloads, delete `Bundle` + `bundles` Map + 75-line update handler | **High** | ~8 h |
| 10d — External sources + ikLlama | yt-dlp/gallery-dl stdout parsers, `registerExternal` integration, ikLlama via `fetch-stream` transport | Med–High | ~6 h |
| 10e — Frontend + SSE | `GET /api/downloads/stream`, `@bonobo/ui` type bump, `useDownloads` global stream, group rendering | Medium | ~5 h |
| 10f — Cleanup + docs | Orphan `*.part` GC sweep, CLAUDE.md updates, operator guide | Low | ~2 h |

**Total: ~29 h.** Best landed across **4 PRs** along these phase boundaries: PR1=10a+10b, PR2=10c (isolated worktree, gated on HF e2e), PR3=10d+first half of 10e, PR4=rest.

### Validation gate

```bash
cd server && bun test                  # 132+ pass (pre-existing)
cd shared && bun test                  # all pass
cd server && bun run typecheck         # clean
cd src && bun run typecheck            # clean
cd src && bun run lint:css             # warn baseline preserved
bun run test:e2e                       # Downloads tab + models-browse extension passes
```

Plus per-phase manual checks: HF model download (single + split + mmproj), yt-dlp single video + 3-item playlist, gallery-dl 5-item gallery, ikLlama updater visible in Downloads tab, server-restart `*.part` cleanup.

---

## Execution notes

- **Phase 0 ships first** — clears accumulated library changes so downstream phases see a stable base.
- **Phases 1 → 2 → 3 can land in the same week.** Independent except Phase 2 depends on the Phase 1 lockfile.
- **Phase 4 should precede Phase 5b.** Cleaning `any` first means TypeScript 6 surfaces real problems, not noise.
- **Phase 5e is the single riskiest item** — Friday-afternoon merge only if rollback confidence is high.
- **Phase 6 can interleave with Phases 1–5** — monolith extractions are mostly independent of dependency upgrades. `6d chatOrchestrator` imports `6c llamaManager`, but the public API doesn't change across either split, so they can land in any order.
- **Phase 10 is independent of 1–9** but overlaps Phase 6 conceptually (`modelPortal` is a Phase 6 monolith target). If both phases land in the same window, do 10c first — it shrinks `services/modelPortal/download.ts` by ~150 LOC and simplifies any subsequent split.

---

## Not listed (reviewed and dismissed)

| File | Lines | Decision |
|------|-------|----------|
| `server/src/services/agents/researchAgentService.ts` | 482 | Large but single-responsibility (research agent) |
| `server/src/services/mcp/mcpConnectionManager.ts` | 298 | Manageable complexity, already well-structured |
| `server/src/services/tools/toolRouter.ts` | 241 | Single responsibility (tool routing) |
| `server/src/services/systemPrompt.ts` | 183 | Reasonable size for what it does |
