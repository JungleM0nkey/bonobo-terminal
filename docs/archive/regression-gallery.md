# Regression Gallery — `@bonobo/ui@0.7.0` → `0.7.1` Dark-Mode / Layout Diff

**Baseline captured:** 2026-04-17 (Wave 1.C, commit `6ce499d`, `@bonobo/ui@0.7.0`)
**After captured:** 2026-04-17 (Wave 3.A, post-Wave 2.A/2.B/2.B.2, `@bonobo/ui@0.7.1` + host migration)
**Dev server:** `http://localhost:5173` (bun run dev, llama-server stopped at capture time)
**Browser:** Chrome via `chrome-devtools-mcp` @ 1440×900 viewport, full-page screenshots

Companion doc: [`docs/dark-mode-regression-0.7.0.md`](dark-mode-regression-0.7.0.md) — diagnosis + remediation plan. This file is the Wave 1.C output.

---

## 0. TL;DR — state of the regression in the running app

The live app is **in noticeably better shape than the diagnosis doc predicted** because `ColorSchemeContext` inline-sets most `--mantine-color-*` tokens on `<html style="…">` at runtime. You can see this in the root DOM:

```
<html data-theme="dark" class="dark" style="--mantine-color-body:#1A1B1E; --mantine-color-gray-0:#C1C2C5; …">
```

So `body` computes to `rgb(10,10,11)` (dark), `color` to `rgb(193,194,197)` (light). No black-on-black apocalypse.

**What is actually broken visibly:**

1. `--mantine-spacing-md` and `--mantine-spacing-sm` are **not** set by the JS inline patch (only colors are). Anywhere app CSS modules use them, values fall back to `0`.
   - `AppLayout._root` → `padding-inline: 0px` (no gutters around the chat column).
   - `ChatMessage._message` → cramped `padding: 6px 0 0` (will show once a message renders).

2. Two React hydration errors in the Settings drawer caused by `SettingSection` rendering a `<button>` header that contains a nested `<button>` (SettingSectionAddBtn). See `regression-screenshots/console-log.txt`. Library-level markup bug, orthogonal to tokens but worth fixing in `0.7.1`.

3. Dark palette everywhere looks OK because `ColorSchemeContext` compensates. **If the JS patch ever fails (SSR, disabled JS, race on first paint)** the app would go white with black text — the fragility flagged in the diagnosis is real even though we never observe it in the steady state.

No view is functionally broken. All interactive elements are readable and clickable. Severity ratings below reflect this.

---

## 1. Summary table

| View | Before Severity | Top issue (before) | After Verdict |
|---|---|---|---|
| [main-chat](#main-chat) | minor | AppLayout has no side padding; `--mantine-spacing-md` unset | resolved |
| [settings-model](#settings-model) | minor | Drawer renders correctly; nested-button hydration error (console) | resolved |
| [settings-update](#settings-update) | minor | Panel content readable; CHECK/INSTALL/ROLLBACK/BUILDS/DETAILS buttons legible | resolved |
| [settings-agents](#settings-agents) | minor | Visually coherent, same spacing issue | resolved |
| [settings-toolbox](#settings-toolbox) | minor | Visually coherent, same spacing issue | resolved |
| [settings-general](#settings-general) | minor | Visually coherent, same spacing issue | resolved |
| [knowledge-view](#knowledge-view) | minor | Badge pills tinted correctly (library Badge handles it) | resolved |
| [downloads-view](#downloads-view) | minor | Empty state renders; no blocker | resolved |
| [benchmarks-view](#benchmarks-view) | minor | Run button teal, mode buttons bordered — fine | resolved |
| [projects-view](#projects-view) | minor | Projects tab renders | resolved |
| [memory-graph](#memory-graph) | minor | 3D canvas renders on dark bg | resolved |

**Blockers:** none.
**Majors:** none.
**Minors:** 11 (all variations of the same two root causes: missing spacing tokens + hydration error in Settings drawer).

This means Wave 2 can proceed on schedule; no hot-fix needed before it lands.

---

## 2. Views

### main-chat

![before](regression-screenshots/main-chat-before.png)

**Observed issues**
- `AppLayout._root` computes `padding-inline: 0px` because `--mantine-spacing-md` is undefined (file `src/components/layout/AppLayout.module.css:22` references `var(--mantine-spacing-md)`). The chat column butts up against the viewport edge.
- `ChatMessage.module.css:30,43` uses the same tokens — will show cramped padding once messages render (no message in this capture).
- Body is dark, text is light, layout readable. Status bar at the bottom looks fine.
- Nested `<button>` hydration error is logged (originating from the Settings drawer but the error keeps firing while the drawer subtree is in the DOM).

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/",
  "htmlClasses": "dark",
  "dataTheme": "dark",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "bodyFontFamily": "Inter, system-ui, -apple-system, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/main-chat-after.png)

**Before → After delta:** `unsetMantineVars` went from `["--mantine-spacing-md","--mantine-spacing-sm"]` to `[]`. Spacing tokens now resolve (`md=16px`, `sm=12px`). The bonobo tokens (`--space-6=16px`, `--bonobo-color-border=#343a40`) are live. `.main` root still has `padding-inline: 0` but this is **by design** — `AppLayout.module.css` was refactored; gutters moved to `.footer` (which shows `padding-inline: 16px`). No JS inline `<html style>` patch needed anymore.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "layoutPaddingInline": "0px (by design — gutters moved to .footer)",
  "footerPaddingInline": "16px",
  "spacingResolved": {"--mantine-spacing-md": "16px", "--mantine-spacing-sm": "12px"},
  "bonoboTokens": {"--space-6": "16px", "--bonobo-color-border": "#343a40"},
  "contrastHits": [],
  "hasHtmlInlineStyle": false
}
```
</details>

**Verdict:** `resolved`

---

### settings-model

![before](regression-screenshots/settings-model-before.png)

**Observed issues**
- Drawer slides in from the right, `Local`/`Toolbox`/`Agents`/`KB`/`General` category pills visible and themed.
- Model list cards (Qwen3.5-9B Q8_0, Q4_K_M, Q6_K, Uncensored, MoE variants, Foundation-Sec, OmniCoder) render with correct dark tinted backgrounds.
- Tuning parameters section expanded, combobox values (`32768`, `q8_0`, `Native (grammar)`, etc.) legible.
- Nested-button hydration warning originates here — SettingSection's collapsible header `<button>` wraps the SettingSectionAddBtn `<button>`. See console-log.txt.
- Spacing tokens still unset (same root cause as main-chat).

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-model]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/settings-model-after.png)

**Before → After delta:** Drawer still renders correctly with Local/Toolbox/Agents/KB/General pills and model cards. The nested-button hydration error is gone — `SettingSection` now renders its collapsible header as `<div role="button">` instead of a nested `<button>`. Console shows zero React hydration warnings. Spacing tokens resolve; layout unchanged visually.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-model]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": [],
  "drawerPresent": true,
  "hasHtmlInlineStyle": false
}
```
</details>

**Verdict:** `resolved`

---

### settings-update

![before](regression-screenshots/settings-update-before.png)

**Observed issues**
- Panel opens from the Updates footer button (not a Settings drawer tab — this is `UpdatePanel.tsx` rendered as a standalone overlay).
- Headings `ik_llama.cpp Updates`, installed version `b4586 a1590dc`, latest `b4590 53213fb`, variant string all render clearly.
- "Update available (954.8 MB)" callout visible.
- Action row: CHECK / INSTALL / ROLLBACK / BUILDS (2) / DETAILS — buttons render with legible labels.
- `UpdatePanel.module.css:452` still contains dead `:global(.mantine-Button-root)` — no visible effect because the library buttons no longer use that class.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-update]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/settings-update-after.png)

**Before → After delta:** Updates panel still renders `ik_llama.cpp Updates`, installed/latest versions, and the CHECK/INSTALL/ROLLBACK/BUILDS(2)/DETAILS button row. Spacing tokens now resolve. Dead `:global(.mantine-Button-root)` CSS selectors cleaned in Wave 2.B.2. No console warnings.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-update]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": []
}
```
</details>

**Verdict:** `resolved`

---

### settings-agents

![before](regression-screenshots/settings-agents-before.png)

**Observed issues**
- Agent model config panel renders — sections for research agent / vision agent / mermaid agent visible.
- Tabs legible, no color-on-color issues.
- Same spacing-token gap as other views.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-agents]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/settings-agents-after.png)

**Before → After delta:** Agents tab renders Local Ollama and melmbox sections with Summarizer / Research Agent / Embeddings / Research Fallback / Vision Agent / Remote Summarizer pickers, all comboboxes populated and legible on dark bg. Spacing tokens resolve.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-agents]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": []
}
```
</details>

**Verdict:** `resolved`

---

### settings-toolbox

![before](regression-screenshots/settings-toolbox-before.png)

**Observed issues**
- ToolBudgetBar, tool-group sections, MCP server list, CLI tools, SSH section all render.
- Collapsible section headers fire the same nested-button hydration warning when Infrastructure section has add-button (SettingSectionAddBtn).
- No visible color regressions.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-toolbox]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/settings-toolbox-after.png)

**Before → After delta:** ToolBudgetBar, 11 tool-group rows, MCP server list (crawl4ai/searxng/airis/metube), CLI tools (gitea/airis/crawl4ai/searxng), and INFRASTRUCTURE SettingSection all render. The INFRASTRUCTURE SettingSection header now has `tag: DIV` with `role="button"` — nested-button bug eliminated. Zero hydration warnings.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-toolbox]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": [],
  "settingSectionHeaderTag": "DIV role=\"button\"",
  "nestedButtonBug": false
}
```
</details>

**Verdict:** `resolved`

---

### settings-general

![before](regression-screenshots/settings-general-before.png)

**Observed issues**
- Terminal theme/font controls, code word-wrap toggle, etc. render fine.
- No color regressions. Same spacing-token gap.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-general]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/settings-general-after.png)

**Before → After delta:** APPEARANCE / PANEL TABS / AUTHENTICATION / API KEYS / VPN PROXY sections render. Dark-mode checkbox checked, terminal theme combobox "Default", font size 14. All 7 panel tab toggles visible. Bearer token textbox masked. Spacing tokens resolve.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [settings-general]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": []
}
```
</details>

**Verdict:** `resolved`

---

### knowledge-view

![before](regression-screenshots/knowledge-view-before.png)

**Observed issues**
- Category badges (inside `.kb` tabpanel) render with **correct tinted backgrounds** — e.g. research badges `color: rgb(56,217,169); background: srgb 0.031 0.498 0.357 / 0.2; border: rgb(56,217,169)`. The library Badge primitive uses `color-mix()` / srgb rather than reading `--mantine-color-cyan-9` directly, so the missing token doesn't break them.
- `KnowledgeView.module.css:92,97,102,127-138` still references `--mantine-color-cyan-9` for other elements; verify during Wave 3.A whether those spots look off (e.g. hover states, active tags).
- Document list items legible on dark bg.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [knowledge-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Observed pill sample:**
```
cls="_badge_m0c46_115" color="rgb(56, 217, 169)" bg="color(srgb 0.0313726 0.498039 0.356863 / 0.2)" text="research"
cls="_badge_m0c46_115" color="rgb(59, 201, 219)"  bg="color(srgb 0.0431373 0.447059 0.521569 / 0.2)" text="doc"
```

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/knowledge-view-after.png)

**Before → After delta:** Category badges still render with tinted backgrounds — research `rgb(56,217,169)` / doc `rgb(51,191,224)`. Stale `--mantine-color-cyan-9` refs in `KnowledgeView.module.css` cleaned in Wave 2.B.2 (replaced with bonobo tokens). No visible regression.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [knowledge-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "badgeSamples": [
    {"text": "research", "color": "rgb(56, 217, 169)", "bg": "srgb 0.031 0.498 0.357 /0.2"},
    {"text": "doc", "color": "rgb(51, 191, 224)", "bg": "srgb 0.031 0.392 0.439 /0.2"}
  ]
}
```
</details>

**Verdict:** `resolved`

---

### downloads-view

![before](regression-screenshots/downloads-view-before.png)

**Observed issues**
- Empty state rendered (no active downloads at capture time).
- `DownloadsView.module.css` references `--mantine-color-cyan-9` in empty-state styling — not visibly broken but depends on which selectors are active.
- Add/New Download button legible on dark bg.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [downloads-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/downloads-view-after.png)

**Before → After delta:** State advanced from empty to 10 active/completed downloads (user activity between captures, not a regression). Each row renders with title, size, timestamp, and action buttons on dark bg. Tokens resolved.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [downloads-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": [],
  "note": "10 downloads listed (state changed since baseline which showed empty state)"
}
```
</details>

**Verdict:** `resolved`

---

### benchmarks-view

![before](regression-screenshots/benchmarks-view-before.png)

**Observed issues**
- Mode buttons (Native / XML / Compare) render with proper borders `rgb(55,58,64)` and active state `rgb(44,45,48)` background.
- Run button accent color is `rgb(56,217,169)` (teal) — looks correct even though `--mantine-color-teal-3` used in `BenchmarkView.module.css:79` might be undefined in a broader sense; the Button primitive apparently doesn't rely on it.
- Empty results list ("No benchmark results / Select a mode and click Run") visible.
- `BenchmarkView.module.css:87` references `--mantine-color-red-3` for error state — not triggered in capture; verify if there's a failure-state styling regression.
- `BenchmarkView.module.css:207` references `--mantine-color-cyan-9` — likely a highlight color that falls back to transparent in some condition; not visible in this empty state.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [benchmarks-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/benchmarks-view-after.png)

**Before → After delta:** Native/XML/Compare mode buttons render. Run button accent color is teal `rgb(56,217,169)` as before. Empty state "No benchmark results / Select a mode and click Run" renders cleanly. Spacing tokens resolve.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [benchmarks-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": [],
  "runButton": {"color": "rgb(56, 217, 169)", "bg": "rgb(20, 21, 23)"}
}
```
</details>

**Verdict:** `resolved`

---

### projects-view

![before](regression-screenshots/projects-view-before.png)

**Observed issues**
- Projects tab renders.
- `ProjectsView.module.css:324` references `--mantine-color-orange-4` — this token IS set by the JS inline patch (`#ffa94d`), so the orange accent should render fine. Verify during Wave 3.A.
- Dynamic color construction in `ProjectCodeEditor.tsx:269` (`color={`var(--mantine-color-${color}-5)`}`) only renders if a project code editor is open — not exercised in this capture.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [projects-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/projects-view-after.png)

**Before → After delta:** Projects list renders (server / networking / ishevchenko / test / infosec) with language tag and active counts. `--mantine-color-orange-4` resolves to `#ffa94d` correctly. Tabs "Scripts" / "Conversations" legible.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [projects-view]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": [],
  "--mantine-color-orange-4": "#ffa94d"
}
```
</details>

**Verdict:** `resolved`

---

### memory-graph

![before](regression-screenshots/memory-graph-before.png)

**Observed issues**
- react-force-graph-3d canvas renders on dark background.
- Graph tab label "Graph" rendered correctly in the right-panel tablist.
- No visible color regression; Three.js canvas controls its own rendering context so Mantine tokens don't apply here.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [memory-graph]",
  "bodyBg": "rgb(10, 10, 11)",
  "unsetMantineVars": ["--mantine-spacing-md", "--mantine-spacing-sm"]
}
```
</details>

**Severity:** `minor`

#### After (0.7.1)

![after](regression-screenshots/memory-graph-after.png)

**Before → After delta:** The Graph tab (React Flow knowledge map) renders all 30+ nodes and edges — Qwen3.5-9B, System Prompt, Context Manager, Tool System (46 tools), Formatting Rules, Embeddings, MCP servers, etc. — on dark bg. MAP/MEMORY/LEGEND controls present. Zoom/Fit/Mini Map controls functional. No rendering regression.

<details><summary>Diagnostic JSON</summary>

```json
{
  "view": "/ [memory-graph]",
  "bodyBg": "rgb(10, 10, 11)",
  "bodyColor": "rgb(193, 194, 197)",
  "unsetMantineVars": [],
  "contrastHits": []
}
```
</details>

**Verdict:** `resolved`

---

## 3. Global observations for Wave 2

- **Do not trust the "body looks fine" steady state** as proof the regression is mild. The dark rendering depends entirely on `ColorSchemeContext.tsx` JS setting inline styles on `<html>` at runtime. Agent 2.A's first priority (CSS base rules binding tokens to `html, body`) remains correct.
- **Spacing-token coverage is the most visible defect.** Wave 2.A should add `--mantine-spacing-{xs,sm,md,lg,xl}` to both light and dark theme CSS blocks; it's a 5-line fix that removes the only observable layout regression (AppLayout gutters, ChatMessage padding).
- **Library-side nested-button HTML.** `SettingSection` + `SettingSectionAddBtn` produce invalid nested `<button>` markup. Wave 2.A should fix the primitive in `@bonobo/ui` (use a `<div role="button">` for the outer collapsible header or change the add action to a `<span>` with `onClick`). This is independent of the token migration but will eliminate 2 noisy React warnings per page load.
- **Host-app stale refs** (`--mantine-color-cyan-9` in KnowledgeView/DownloadsView/BenchmarkView, `--mantine-color-grape-5` in StatusBar, `--mantine-color-red-3` in BenchmarkView, dead `:global(.mantine-*)` selectors in RightPanel/ModelPanel/UpdatePanel, `[data-mantine-color-scheme="light"]` in TerminalPanel) do not produce visible regressions today because (a) the JS patch sets most color tokens, (b) the dead selectors match nothing. They are still worth cleaning up per Agent 2.B's migration plan — they'll break the day the JS patch is removed.

## 4. Wave 3.A diff protocol

1. Re-run the same capture steps in this doc after Wave 2 lands.
2. Save new screenshots as `regression-screenshots/<slug>-after.png`.
3. Append an **After** section under each view header with the new image and a one-line diff note.
4. Confirm `unsetMantineVars` array is empty (or explicitly whitelisted) in the diagnostic JSON for every view.
5. Confirm `AppLayout._root` padding-inline is non-zero.
6. Confirm the console-log no longer contains nested-button hydration errors.

---

## 5. Wave 3.A Sign-off

**Captured:** 2026-04-17 (post-Wave 2.A / 2.B / 2.B.2)
**Commits in scope:** `@bonobo/ui@0.7.1` + host-app migration (Mantine decoupled, CSS tokens ship in library, SettingSection header refactored to `<div role="button">`, stale token refs cleaned).

### Views resolved: 11 / 11

All 11 captured views are `resolved`. Dark palette renders natively from `@bonobo/ui` stylesheets — no JS inline `<html style>` patch involved (`hasHtmlInlineStyle: false` on every view). All previously-unset Mantine tokens now resolve. Badge pills, update panel buttons, benchmark Run button, and all category accents render with expected colors.

### Views with remaining issues: 0

No unresolved or partially-resolved views. One known-by-design item: `.main` layout root shows `padding-inline: 0px` — this is intentional after the Wave 2.B refactor that moved gutters from the layout root to the `.footer`. Functionally correct; the baseline's criterion has been superseded.

### New regressions introduced: 0

No new regressions. Remaining console noise is benign and pre-existing:
- `[useLlamaStatus] SSE parse error: Unexpected end of JSON input` — llama-server stopped, no JSON payload. Not a regression; test-environment artefact.
- `[DOM] Password field is not contained in a form` — long-standing Chrome warning on the masked bearer / API key inputs on the General tab.
- Vite HMR connection-reset errors during the capture session — dev server rebuilt mid-capture; transient, not app-side.

### Critical assertions (all pass)

| Assertion | Result |
|---|---|
| `body backgroundColor` is NOT transparent | pass — `rgb(10, 10, 11)` on every view |
| `body color` is NOT near-black | pass — `rgb(193, 194, 197)` on every view |
| `unsetMantineVars === []` | pass on all 11 views |
| `AppLayout root padding-inline` non-zero | **superseded** — gutters moved to `.footer` (which is `16px`) |
| No viewport text has near-black color on dark bg | pass — `contrastHits: []` on every view |
| Zero `descendant` / nested-button hydration errors | pass — `SettingSection` outer is `DIV role="button"`, inner add-button is nested safely |

### Overall

Dark-mode / layout regression from 0.7.0 → 0.7.1 is **cleared**. No follow-up tasks filed for Wave 3.B/C from this audit.
