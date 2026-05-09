# UI/UX Polish Pass — Roadmap

**Date:** 2026-04-23
**Scope:** Six discrete UI/UX defects across Settings and the right panel. Each issue is independently mergeable; no shared refactor or blocking architectural change.
**Execution model:** Multiple subagents dispatched per-issue (or per-group) with warp-grep for discovery and Morph `edit_file` for surgical edits.

---

## Issue Matrix

| ID  | Area                          | Complexity | Suggested Agent                 | Files Touched |
|-----|-------------------------------|-----------:|---------------------------------|--------------:|
| 1.1 | Section header overflow       | Low        | `tailwind-frontend-expert`      | 1–2 CSS       |
| 1.2 | Built-In Tools polish (3x)    | Medium     | `frontend-developer`            | 3–4 TSX + CSS |
| 1.3 | Tool details modal rework     | High       | `frontend-design` (skill) + `ui-designer` | 1 TSX + 1 CSS |
| 1.4 | Providers tab memory          | Medium     | `react-component-architect`     | 2 TSX + 1 store |
| 1.5 | Duplicate Export button       | Trivial    | direct edit (no agent)          | 1 TSX         |
| 1.6 | Right/left tab header height  | Low        | direct edit (no agent)          | 1 CSS         |

---

## Issue 1.1 — Settings Section Header Overflow

**Symptom:** Toolbox, KB, and General section headers render wider than the section box beneath them (overflow to the right).

**Known facts**
- Shared primitive: `src/components/settings/SettingSection.tsx` + `SettingSection.module.css`
- `.header` is `display: flex; width: 100%` — the title already truncates via `flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap`
- `.section` has `border: var(--border-default)` + `background: var(--bonobo-color-border)` (gap-fill via 1px gap on flex children)
- Content area (`SettingsDrawer.module.css .content`): `padding: 14px 16px; scrollbar-gutter: stable`

**Hypothesis:** The overflow is likely a child row (e.g. a long `.rowDesc`, a `ProviderGroup`, or a `SettingBlock` with an unconstrained child like `<TextInput>` or a horizontal list) exceeding parent width, with no `min-width: 0` cascading into the section. The header itself can't overflow — the *section* appears narrower than the *header* because the header's dark background is painted on a correct-width flex item while a sibling below has a wider element pushing horizontal scroll.

**Agent dispatch — Diagnose + Fix**
Dispatch `tailwind-frontend-expert` with:
> "Reproduce the overflow in Settings > Toolbox, KB, General. Grep for any row with missing `min-width: 0`, any `.rowDesc` without `overflow-wrap: anywhere` / `word-break`, any `SettingBlock` children (TextInput, ProviderGroup, badge lists) that can exceed their container. Fix at the CSS level — do not change the JSX."

**Expected edits**
- `src/components/settings/SettingSection.module.css` — add `min-width: 0` to `.section` (belt-and-braces), ensure `.rowDesc` wraps (`overflow-wrap: anywhere`), confirm `.block` clips children (`min-width: 0; overflow: hidden`)
- Possibly `src/components/settings/BuiltinToolsSection.module.css` (filter wrapper), `KbPanel.module.css`, `GeneralSettingsTab.module.css`

**Grep targets (warp)**
- `"rowDesc"` — all usages + CSS
- `"SettingBlock"` — confirm children constraints
- `"min-width"` in settings/*.module.css — find gaps

**Verification**
- Manual: open each tab, shrink the drawer; header background must stop at the same right edge as `.section` box.
- CSS lint: `cd src && bun run lint:css` (no new errors).

**Definition of done**
- No horizontal scroll inside Toolbox / KB / General sections.
- Header dark bar right edge == section box right edge across all three tabs.

---

## Issue 1.2 — Built-In Tools: Filter Placement, Default Collapse, Remove Row Badge

Three related edits in the same component. Single agent handles all three.

### 1.2.a — Move filter into the Built-In Tools section header

**Current:** `BuiltinToolsSection.tsx:179–187` — filter lives in its own `<SettingBlock>` above the categories, but the component is wrapped in a parent `<SettingSection title="Built-In Tools">` from `SettingsDrawer.tsx:351`.

**Target (locked per Q1=B):** A collapsed `IconSearch` button in the header's action slot. On click/focus, it expands inline to a compact `<TextInput variant="terminal">`. On blur with empty value, it collapses back to the icon. When a filter is active, it stays expanded (the filter chip is visible).

**Implementation notes**
- Use the existing `action` prop on `SettingSection` (no new `headerRight` slot needed).
- Local `[expanded, setExpanded] = useState(false)` inside a new `<BuiltinToolsFilter>` composite component, or co-located in `BuiltinToolsSection`.
- Auto-expand when `filterQuery !== ""` so programmatic filters stay visible.
- Input width animates from 0 → ~180px via CSS transition on `width` + `opacity`.
- On `Escape`, clear + collapse.

**Edits**
- `src/components/settings/SettingSection.tsx` — extend `action` prop OR add `headerRight` prop (depends on Q1)
- `src/components/settings/SettingSection.module.css` — style the new slot (align-center, flex-shrink, max-width)
- `src/components/settings/SettingsDrawer.tsx` — pass filter state down to `SettingSection` via new prop, or lift filter state from `BuiltinToolsSection` up
- `src/components/settings/BuiltinToolsSection.tsx` — remove the inline `<SettingBlock>` wrapper; accept `filterQuery` + `onFilterChange` as props (controlled from parent)

### 1.2.b — Collapse all Built-In Tools subsections by default

**Current:** `BuiltinToolsSection.tsx:50` — `setExpandedCategories(new Set(data.categories.map(c => c.id)))` expands everything on load.

**Edit (one line)**
- Change to `setExpandedCategories(new Set())`
- Line 214 already forces expansion during filtering (`isExpanded = isFiltering || expandedCategories.has(category.id)`) — no change needed.

### 1.2.c — Remove category badge from tool rows

**Current:** `ToolRow.tsx:69` — `<span className={classes.categoryBadge}>{tool.categoryLabel}</span>`

**Edits (Q2=keep in modal)**
- `src/components/settings/ToolRow.tsx` — delete the span (line 69)
- `src/components/settings/ToolRow.module.css` — delete `.categoryBadge` rule (lines 59–97)
- **KEEP** the badge in `ToolSchemaModal.tsx:37` — the modal still surfaces category since the modal can be opened from search results where subsection context is lost.

**Agent dispatch**
Dispatch `frontend-developer` with:
> "Implement three related changes in Settings > Toolbox > Built-In Tools: (a) move filter TextInput from `BuiltinToolsSection.tsx:179-187` into the parent `SettingSection` header via new `headerRight` slot; (b) change default expanded categories from all-expanded to all-collapsed at line 50; (c) delete the `.categoryBadge` span at `ToolRow.tsx:69` and its CSS. Preserve filter-forces-expand behavior. Use Morph `edit_file`. One edit per file."

**Verification**
- Open Settings > Toolbox. All subsections start collapsed. Filter input sits in the BUILT-IN TOOLS header bar. Tool rows no longer show `[core]` / `[web]` / etc. badges.
- Type in filter — subsections auto-expand, only matching rows visible.
- Clear filter — subsections re-collapse.
- Typecheck: `cd src && ./node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit -p src/tsconfig.json`

---

## Issue 1.3 — Tool Details Modal Rework

**Current state** (`src/components/settings/ToolSchemaModal.tsx`, 73 lines):
- `<Modal size="lg">` with title = tool name
- Description paragraph
- Single flex-wrap badge row: category, risk (colored), availability, trigger keywords, token cost
- Conditional destructive-tool `<Alert color="red">`
- "Input schema" h4 + `<CodeMirror>` (JSON, read-only, dark)
- "Output schema: not yet captured" placeholder `<em>`
- `<Modal.Footer>` with Close button

**Known issues**
- Badge row has no vertical spacing control (just 12px margin-bottom in flex wrap)
- No clear hierarchy between metadata, schema, and docs
- CodeMirror height unconstrained — can dominate the modal
- Placeholder "Output schema" line looks unfinished / dev-note-y
- Triggers badge can be very wide (comma-joined keyword list) and breaks the badge grid

**Design targets**
- Clear sections: **Header** (name, one-line description, risk pill) | **Metadata** (key-value grid: category, availability, triggers, cost) | **Schema** (input schema, scrollable, max-height) | **Actions** (close, copy schema, open docs?)
- Predictable layout at all sizes
- Typography hierarchy consistent with other `@bonobo/ui` modals (e.g. preset detail modal)
- Preserve destructive warning prominence

**Agent dispatch — two-phase**

**Phase A: Design** — Invoke `frontend-design` skill + dispatch `ui-designer` subagent:
> "Redesign the tool details modal at `src/components/settings/ToolSchemaModal.tsx`. Current: flat stack of description + horizontal badge row + JSON viewer + placeholder. Target: distinct sections (Header, Metadata key-value grid, Schema, Footer), consistent with bonobo's monospaced/brutalist aesthetic. Reference tokens from `src/theme/*` and `@bonobo/ui` `Modal` primitive. Constraints: size="lg", destructive tools still get red Alert, CodeMirror with max-height ~360px and its own scroll, `Modal.Footer` for actions. Produce a Figma-less spec as structured markdown: section names, CSS grid / flex rules, spacing tokens, typography. Do NOT write code."

**Phase B: Implement** — Dispatch `frontend-developer` with the spec:
> "Implement the spec at [path to spec] in `src/components/settings/ToolSchemaModal.tsx` and `ToolSchemaModal.module.css`. Preserve all current data (category, risk, availability, triggers, cost, destructive alert, JSON schema). Use `@bonobo/ui` `Modal`/`Button`/`Alert` primitives. Constrain CodeMirror to max-height 360px with internal scroll. **DELETE the 'Output schema: not yet captured' placeholder line entirely (Q3).**"

**Scope locked: full redesign (Q5)**
Not a polish pass. Deliverables include:
- New section structure (Header, Metadata grid, Schema, Actions)
- Copy-schema-to-clipboard button in footer
- Link to tool docs (if `tool.docsUrl` exists on `EnrichedTool`; otherwise scope cut)
- Keyboard shortcut `Ctrl+C` on focused schema copies JSON
- Typography hierarchy consistent with `@bonobo/ui` modal conventions
- Design spec document committed at `docs/designs/tool-details-modal-2026-04-23.md` before implementation starts

**Verification**
- Open modal for a low-risk tool (e.g. `read_file`), a triggered tool (e.g. `web_crawl`), a destructive tool (e.g. `exec_script` cast destructive), a tool with a huge schema (e.g. `exec_tool_chain`).
- Layout holds at 800px, 600px, and 400px modal width (via browser devtools).
- Copy-schema button (if added per design) works.
- Typecheck + CSS lint clean.

---

## Issue 1.4 — Providers Tab Memory + Active-Preset Auto-Select

**Current behavior (all broken):**
- `SettingsDrawer.tsx:53` — `activeTab` is local `useState`, defaults to `"local"`, resets every open.
- No persistence in `useUIStore` (ui state) or `useSettingsStore` (preferences).
- No logic to map active preset's `remote: boolean` → which of {`local`, `remote`} to open.
- `"local"` tab preselects the qwen preset via `useModelPanelState` (hooks `activePresetId`).

**Target behavior**
1. When the Settings drawer opens, restore the last-active tab (`local` / `remote` / `toolbox` / `agents` / `kb` / `general`).
2. If the app-level auto-opens Providers (existing `settingsRequestedTab` flow in `useUIStore`), the chosen subtab (`local` vs `remote`) is derived from the *currently active preset's `remote` flag*.
3. When no preset is active, open the `local` tab with **no preselection** (no qwen highlighted).

**Implementation plan**

**a. Persist `lastSettingsTab` in `useUIStore` (Q4=persist across app restarts)**
- Add `lastSettingsTab: SettingsTab` (default `"local"`) to `useUIStore`
- Add setter `setLastSettingsTab`
- **Persist via `zustand/middleware` `persist` to localStorage.** Check whether `useUIStore` already uses `persist` — if yes, add the field to the `partialize` allowlist; if no, wire `persist({ name: 'bonobo.ui.v1', partialize: (s) => ({ lastSettingsTab: s.lastSettingsTab }) })` for this single field so we don't accidentally start persisting transient UI flags.
- In `SettingsDrawer.tsx:53`, initialize `useState<SettingsTab>(useUIStore.getState().lastSettingsTab)`; on `setActiveTab`, also call `useUIStore.getState().setLastSettingsTab(tab)`
- Validate on load: if stored tab is not in the `SettingsTab` union (future schema change), fall back to `"local"` to prevent a broken drawer.

**b. Active-preset → local/remote decider**
- On drawer open, if `settingsRequestedTab === "providers"` (or however the external trigger is keyed), read `activePreset` from `useModelPanelState`
- If `activePreset.remote === true` → set activeTab to `"remote"`
- Else → set activeTab to `"local"`
- If `activePreset == null` → fall back to `lastSettingsTab` when it's `local`/`remote`, else `"local"`

**c. Suppress qwen preselection when no preset is active**
- In `useModelPanelState` (`src/hooks/useModelPanelState.ts`), ensure the initial `activePresetId` stays `null` when the server has no running preset.
- In `ModelPanel.tsx`, guard the "selected" visual state: `activePresetId && p.id === activePresetId` — it likely already does this. The defect may be a default-preset fallback elsewhere (e.g. `presetList[0]` highlighting). Grep for `presetList[0]` / `defaultPreset` / `first preset` to confirm.

**Agent dispatch**
Dispatch `react-component-architect` with:
> "In `/home/ishevchenko/bonobo-terminal/src`, implement Settings tab memory and active-preset auto-select. Three edits: (1) add persisted `lastSettingsTab` field to `src/stores/uiStore.ts` with zustand persist; (2) in `SettingsDrawer.tsx`, seed activeTab from that store and write-through on change; (3) in ModelPanel + `useModelPanelState`, ensure when `activePresetId === null` NO preset card is visually selected. Grep for `presetList[0]`, `defaultPreset`, any fallback selection. Include a 'if settingsRequestedTab === providers, pick local/remote based on activePreset.remote' branch in SettingsDrawer."

**Verification**
- Open Settings, switch to Agents, close. Reopen — lands on Agents. ✓
- Stop all llama-server presets. Click the status bar preset pill → settings auto-opens Providers. Shows `local` tab, no card selected. ✓
- Activate a remote preset (e.g. Synthetic API preset). Open Providers → lands on `remote`, remote preset highlighted. ✓
- Activate a local preset. Open Providers → lands on `local`, local preset highlighted. ✓

---

## Issue 1.5 — Duplicate "Export to all folders" Button

**Trivial edit.**

- `src/components/screenshots/ScreenshotsView.tsx:131–142` — delete the `<Tooltip><ActionIcon ...IconFolderShare/></Tooltip>` block inside `.statsBar`.
- Keep the header one at `src/components/layout/RightPanel.tsx:212–216`.
- Verify `handleExportAll` is still referenced (the header button uses a forwarded ref `screenshotsHandleRef.current.exportAll()` — make sure `ScreenshotsView` still exposes it via the imperative handle).

**No agent needed** — single edit via Morph `edit_file`.

**Verification**
- Open right panel > Screenshots. Only one folder-share icon (top-right header). Clicking it still exports all. Export progress indicator still renders in `.statsBar` on the text side (lines 124–129 preserved).

---

## Issue 1.6 — Right Panel Tab Header Height Must Match Left

**Measurements from CSS:**

| Panel                | Container `min-height` | Tab padding   | Border          | Source                          |
|----------------------|------------------------|---------------|-----------------|---------------------------------|
| LEFT `ChatTabBar`    | **35px**               | `7px 10px`    | `border-bottom: 2px` | `ChatTabBar.module.css:1-8`    |
| SETTINGS `.tabBar`   | 35px                   | `7px 14px`    | `border-bottom: 1px` | `SettingsDrawer.module.css:3-11` |
| RIGHT `PanelTabs`    | *library default* (unknown until measured in DOM) | *library default* | library          | `@bonobo/ui` `PanelTabs` |

**The right panel's header delegates to `@bonobo/ui` `PanelTabs`.** Target: 35px `min-height` to match the left chat tab bar.

**Approach (two options)**

- **Option A (preferred, zero library change):** Add a CSS override in `src/components/layout/RightPanel.module.css` scoped to `.tabsWrapper`:
  ```css
  .tabsWrapper [class*="_list_"],      /* PanelTabs.List root */
  .tabsWrapper [class*="_tabs_"] {
    min-height: 35px;
    box-sizing: border-box;
  }
  ```
  Then inspect with devtools to confirm the generated class name pattern; `_list_` / `_tabs_` are guesses — grep the library bundle for the actual hashed module class name, which the agent already identified as `_tabs_` and `_icon_1m3h6_`.

- **Option B (cleaner, needs library release):** Add a `height` or `size="md"` prop to `@bonobo/ui` `PanelTabs` if it's already parameterized. Otherwise requires a `@bonobo/ui` patch release — out of scope for this roadmap unless the user wants to bundle it.

**Edit**
- `src/components/layout/RightPanel.module.css` — add the override rule above.

**Verification**
- Side-by-side visual check: left chat tab strip and right panel tab strip share pixel-perfect baseline.
- DOM inspect: both containers report `offsetHeight === 35`.

---

## Execution Order (suggested)

1. **1.5** (trivial) — clear the easy win first, build confidence.
2. **1.6** (CSS-only) — small scope, visible impact.
3. **1.1** (CSS diagnosis) — independent, stable baseline before touching JSX.
4. **1.2** (a+b+c in one PR) — mid-complexity, no external deps.
5. **1.4** (store + component logic) — touches `uiStore` which other work may care about.
6. **1.3** (design + implement) — largest scope, dispatch design agent in parallel with 1.4 implementation to overlap.

Each issue should ship as its own PR for atomic revert. Issues 1.2.a/b/c can share a PR since they're one component.

---

## Parallelization Strategy

With no cross-dependencies, issues 1.1, 1.2, 1.4, 1.5, 1.6 can all be dispatched to parallel agents in one batch. Issue 1.3 (design phase) runs alongside as a long-lived design task; its implementation phase waits only on the spec.

**Parallel dispatch example** (single message with 4–5 `Agent` calls):
- Agent 1: `tailwind-frontend-expert` → Issue 1.1
- Agent 2: `frontend-developer` → Issue 1.2 (all three sub-items)
- Agent 3: `react-component-architect` → Issue 1.4
- Agent 4: direct edits (no agent) → Issues 1.5 + 1.6 in one batch
- Agent 5: `ui-designer` → Issue 1.3 Phase A (design spec)

After the batch returns, spawn a 6th agent (`frontend-developer`) for Issue 1.3 Phase B.

---

## Tools in Use

- **Warp Grep / `codebase_search`** — initial exploration done; further grep to pinpoint: `presetList[0]`, `defaultPreset`, `.rowDesc`, `SettingBlock` usage, PanelTabs class hashes.
- **Morph `edit_file`** — all code/CSS edits (one call per file per turn).
- **Subagents** — one per issue cluster; parallel dispatch per Phase-4 strategy.
- **Tsc / stylelint** — per-change verification: `cd src && ./node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit -p src/tsconfig.json && bun run lint:css`.
- **Manual visual verification** — each issue has a concrete "open X, observe Y" check.

---

## Out of Scope (deliberately)

- Rewriting `SettingSection` to use `@bonobo/ui`'s `Section`/`Card` primitive (larger refactor).
- Making `@bonobo/ui` `PanelTabs` height configurable via prop (library change).
- Persisting *nested* state (e.g. which Built-In Tools subsection was last expanded). Only `lastSettingsTab` is persisted.
- Adding new tool metadata (output schemas). The placeholder line is deleted per Q3.

---

## Locked Decisions (answers to clarifying questions, 2026-04-23)

- **Q1 → B** — Filter is a collapsed `IconSearch` that expands on click/focus.
- **Q2 → KEEP** — Category badge removed from row only; kept in tool-details modal.
- **Q3 → REMOVE** — Delete the "Output schema: not yet captured" placeholder line.
- **Q4 → PERSIST** — `lastSettingsTab` stored in localStorage via zustand persist.
- **Q5 → FULL REDESIGN** — Issue 1.3 ships a real design-then-implement cycle, not a polish pass.
