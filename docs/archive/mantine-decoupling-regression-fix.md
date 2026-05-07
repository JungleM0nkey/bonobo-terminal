# Mantine-Decoupling Regression Fix

**Date**: 2026-04-17 (opened) · 2026-04-17 (final Wave 2.B.2 — shim retired)
**Commit under investigation**: `6ce499d feat(frontend): full Mantine decoupling — migrate to @bonobo/ui@0.7.0`
**Final status**: App renders correctly at `http://localhost:5173/`. Wave 1 shim retired in Wave 2.B.2 after `@bonobo/ui@0.7.1` shipped native Mantine-token compat. `src/index.css` now holds only four concerns: base font/body, streamdown code-block dark overrides, a single `color-scheme: dark` declaration, and a modal-centering fix.

---

## Context

Commit `6ce499d` dropped `@mantine/*` packages and swapped Mantine primitives for `@bonobo/ui@0.7.0`'s native components. The commit removed `@mantine/core/styles.css` from `src/main.tsx` but left **1027+ references to `--mantine-color-*` CSS variables** across **45 CSS module files** in place. The `@bonobo/ui@0.7.0` compat layer turned out to be incomplete, producing a large, partly-silent visual regression.

Investigation and fix ran inline in the live dev server; no production builds were touched.

---

## Diagnosis

### Root cause

`@bonobo/ui@0.7.0` ships a partial Mantine-token compat layer in `dist/bonobo-ui.css`:

- Some `--mantine-color-*` tokens (e.g. `--mantine-color-dark-{0..9}`, `--mantine-color-body`, `--mantine-color-default-border`, `--mantine-color-default-hover`, `--mantine-color-gray-{0..9}`) **are** defined at `:root` or `.dark`.
- Other tokens (`--mantine-color-text`, `--mantine-color-dimmed`, `--mantine-color-white`, `--mantine-color-default`, and most accent-palette shades: `blue-{4..9}`, `cyan-*`, `green-*`, `orange-*`, `pink-*`, `red-*`, `teal-*`, `violet-*`, `yellow-*`) are referenced inside the library's own component CSS but **never defined at `:root`**.
- The Mantine `grape` palette has no `@bonobo/ui` equivalent at all.

Consequence: `var(--mantine-color-X)` evaluates to "invalid" on any token the library didn't propagate to `:root`, and the consuming CSS property is ignored. Affected surfaces fall back to browser defaults.

### Evidence

Pre-fix runtime probe on `localhost:5173`:

```json
{
  "bodyFont": "Times New Roman",
  "bodyColor": "rgb(0, 0, 0)",
  "bodyBg": "rgba(0, 0, 0, 0)",
  "--mantine-color-text":      "(unset)",
  "--mantine-color-dimmed":    "(unset)",
  "--mantine-color-white":     "(unset)",
  "--mantine-color-default":   "(unset)",
  "--mantine-color-blue-5":    "(unset)",
  "--mantine-color-cyan-4":    "(unset)",
  "--mantine-color-green-5":   "(unset)",
  "--mantine-color-grape-5":   "(unset)"
}
```

Static analysis across `src/**/*.css`:

| Palette family | Ref count |
|---|---|
| `gray-N` | 460 |
| `dimmed` | 453 |
| `dark-N` | 303 |
| `text` | 291 |
| `default*` | 249 |
| `red-N` | 198 |
| `teal-N` | 145 |
| Other palettes | 513 |
| **Total** | **2583** |

(The earlier "1027" figure was line-matches; 2583 is actual `var(…)` occurrences.)

### User-visible symptoms (pre-fix)

- **Global**: every chat message, setting label, button, error, and tooltip rendered in **Times New Roman serif** (no base `font-family`).
- **Chat messages**: body text rendered pure black (`rgb(0, 0, 0)`) on near-black chat bg — effectively invisible.
- **Chat input**: placeholder `"Type a message..."` indistinguishable from background.
- **Chat tab bar**: inactive tab labels (`pixel-vis`, `CVE Analyzer`, …) at ~2-luminance-point contrast.
- **Right panel**: `Terminal / Graph / Downloads / …` tabs muted, status bar barely legible.
- **Knowledge Map / Memory Graph** (not opened during tour, inferred): accent palette tokens (`blue-5`, `cyan-4`, `violet-5`, etc.) all unset → node/category colors silently invalid.
- **Settings drawer**: opens with empty content and a spinner (separate bug — see followups).

---

## Fix (option 3, as chosen)

Three edits:

### 1. `src/index.css` (new)

Comprehensive Mantine compat shim scoped to `:root, .dark`. Defines every `--mantine-color-*` token the app references, using Mantine dark-scheme palette values (preserves current visuals exactly). Hard-codes hex where `@bonobo/ui` has no equivalent (`grape` → violet remap) or where library values drift from what the app was designed against. Also sets a base `html, body { font-family: Inter, system-ui, … }` plus background/color to replace what `@mantine/core/styles.css` used to provide.

**77 accent-palette tokens defined** (blue × 6, cyan × 8, green × 5, orange × 3, pink × 2, red × 9, teal × 9, violet × 8, yellow × 9) + **7 semantic tokens** (`text`, `dimmed`, `white`, `default`, `default-border`, `default-hover`, `body`) + **7 dark-scale aliases** + **3 grape→violet remaps**.

### 2. `src/main.tsx` (import added)

```diff
 import "@bonobo/ui/styles.css";
+import "./index.css";
```

Ordered after `@bonobo/ui/styles.css` so our definitions override the library's scoped ones.

### 3. 45 CSS modules — `gray-N → dark-N` sweep

Mechanical `sed -i -E 's/--mantine-color-gray-([0-9])/--bonobo-color-dark-\1/g'` across every `*.css` file under `src/`. **460 references swapped**, zero visual change (values identical in dark mode — Mantine's dark scheme remaps `gray-N` onto the `dark` ramp).

Rationale: semantic clarification (these were always dark-mode backgrounds, not light grays), and it drops the `gray-N` family from shim responsibility entirely — the tokens now resolve through the library's own `--bonobo-color-dark-N` definitions.

### Post-fix runtime verification

```json
{
  "bodyFont": "Inter, system-ui, -apple-system, \"Segoe UI\", Roboto, …",
  "bodyColor": "rgb(193, 194, 197)",
  "bodyBg":    "rgb(10, 10, 11)",

  "--mantine-color-text":           "#C1C2C5",
  "--mantine-color-dimmed":         "#909296",
  "--mantine-color-white":          "#ffffff",
  "--mantine-color-default":        "#1A1B1E",
  "--mantine-color-default-border": "#373A40",
  "--mantine-color-default-hover":  "rgba(255,255,255,0.07)",
  "--mantine-color-body":           "#1A1B1E",

  "--mantine-color-blue-5":    "#339af0",
  "--mantine-color-cyan-4":    "#3bc9db",
  "--mantine-color-green-5":   "#51cf66",
  "--mantine-color-orange-5":  "#ff922b",
  "--mantine-color-pink-5":    "#e64980",
  "--mantine-color-red-6":     "#fa5252",
  "--mantine-color-teal-5":    "#20c997",
  "--mantine-color-violet-5":  "#845ef7",
  "--mantine-color-yellow-5":  "#fab005",
  "--mantine-color-grape-5":   "#845ef7"   // remapped to violet-5
}
```

Zoomed browser screenshots confirm intended design re-emerges: muted inactive tab labels + accent-underline active tab, status bar readable in Inter, chat bodies legible.

---

## Files changed (uncommitted)

```
src/main.tsx                        (1-line import added)
src/index.css                       (new, ~100 lines)
src/components/benchmarks/BenchmarkView.module.css
src/components/chat/AddToProjectMenu.module.css
src/components/chat/ChatInput.module.css
src/components/chat/ChatMessage.module.css
src/components/chat/ChatMessages.module.css
src/components/chat/ChatTabBar.module.css
src/components/chat/FloatingChatWindow.module.css
src/components/chat/HtmlPreviewWindow.module.css
src/components/chat/ModelPicker.module.css
src/components/chat/ProjectPickerCard.module.css
src/components/chat/ToolCallInline.module.css
src/components/chat/codeBlockOverrides.css
src/components/downloads/DownloadsView.module.css
src/components/knowledge-map/KMapNode.module.css
src/components/knowledge-map/KnowledgeMapView.module.css
src/components/knowledge/KnowledgeView.module.css
src/components/layout/AppLayout.module.css
src/components/layout/ChatPanel.module.css
src/components/layout/RightPanel.module.css
src/components/layout/StatusBar.module.css
src/components/layout/TerminalPanel.module.css
src/components/memory-graph/MemoryGraphView.module.css
src/components/projects/CreateProjectModal.module.css
src/components/projects/ProjectCodeEditor.module.css
src/components/projects/ProjectsView.module.css
src/components/screenshots/ScreenshotsView.module.css
src/components/settings/ApiKeysSection.module.css
src/components/settings/BuiltinToolsSection.module.css
src/components/settings/CliToolSettings.module.css
src/components/settings/EnvironmentSettings.module.css
src/components/settings/ExternalSourceSettings.module.css
src/components/settings/InfrastructureSettings.module.css
src/components/settings/KbPanel.module.css
src/components/settings/McpServerSettings.module.css
src/components/settings/ModelPanel.module.css
src/components/settings/SettingSection.module.css
src/components/settings/SettingsDrawer.module.css
src/components/settings/SpeedTestModal.module.css
src/components/settings/ToolBudgetBar.module.css
src/components/settings/UpdatePanel.module.css
src/components/shared/DirectoryPicker.module.css
src/components/shared/SettingsInput.module.css
src/components/shared/SettingsSelect.module.css
src/components/terminal/TerminalSearch.module.css
src/components/viewer/viewer.module.css
```

(46 files total: `main.tsx` + new `index.css` + 45 CSS modules touched by the `gray → dark` sweep.)

---

---

## Wave 2 — Second-pass regressions (same day, after Wave 1 landed)

The Wave 1 patch above fixed the obvious cases (serif fallback, pure-black chat bodies, unset accent tokens) but left four latent regressions visible during a systematic back-to-back UI tour. Addressed in three passes (`2.A` → `2.B.1` → `2.B.2`).

### Wave 2.A — `color-scheme: dark` + missing primary tokens + tinted `-0/-1` shades

Four additions to `src/index.css`. Proven in-browser via live CSS custom-property probes before landing.

#### 2.A.1 — `color-scheme: dark` on `:root, .dark`

**Symptom**: Inactive chat tabs, placeholder text, status bar, and right-panel tab labels all rendered at ~2-luminance-point contrast against the dark body.

**Root cause**: `@bonobo/ui`'s runtime sets `html.className="dark"` and `data-mantine-color-scheme="dark"`, but never declares the CSS `color-scheme` property. `getComputedStyle(html).colorScheme` was `"normal"`. The CSS `light-dark(a, b)` function resolves to its **first** argument when `color-scheme` is `normal` or `light` — so every `light-dark()` across 20 sites in 7 files was using the LIGHT branch. After the Wave 1 `gray → dark` sed sweep, most light branches contained `var(--bonobo-color-dark-5)` = `#2C2D30` (a dark **background** color used as **text**) → invisible surfaces.

**Fix**: one declaration inside the existing `:root, .dark { … }` block.

```css
:root, .dark { color-scheme: dark; }
```

**Verification** (runtime probe after):
- Inactive tab text: `rgb(44,45,48)` → `rgb(92,95,102)` ( `dark-5` → `dark-3` dim, correct).
- `light-dark(red, lime)` probe element: returns `lime` post-fix, `red` pre-fix.

#### 2.A.2 — `--mantine-primary-color-filled` (and `-hover`, `-light`, `-light-hover`)

**Symptom**: Active tab underline, chat input focus ring, send-button fill, drop-target borders, and ~20 other surfaces showed `currentColor` (i.e. whatever text color cascaded down) instead of the blue accent.

**Root cause**: Shim defined every numeric scale but never the Mantine "primary color" aliases that Mantine 7/8 auto-derived from the theme's primary color name. 49 references across `ChatTabBar`, `ChatInput`, `AddToProjectMenu`, `ModelPanel`, `SettingSection`, `ChatPanel`, `RightPanel`, etc.

**Fix**: 4 lines in the shim pointing at the blue ramp (Mantine's default primary).

```css
--mantine-primary-color-filled: #228be6;        /* blue-6 */
--mantine-primary-color-filled-hover: #1c7ed6;  /* blue-7 */
--mantine-primary-color-light: rgba(51,154,240,0.15);
--mantine-primary-color-light-hover: rgba(51,154,240,0.2);
```

**Verification**: Active chat tab border-bottom went from `rgb(193,194,197)` (inherited text color fallback) to `rgb(34,139,230)` (`#228be6`).

#### 2.A.3 — Translucent tints for accent `-0` / `-1` shades

**Symptom**: `ToolCallInline` banner rendered as a **pale cyan pastel rectangle** inside the dark chat. Pending-approval banner was pale yellow. Error banner was pale red. All incongruous in a dark app.

**Root cause**: Library's `ToolCallInline.module.css` uses `background: var(--mantine-color-cyan-0)` (light mode: `#e3fafc` pastel; dark mode in real Mantine: a 15%-opacity tint of cyan-6). The Wave 1 shim hardcoded the light-mode hex — no runtime remap existed to convert to a dark-mode translucent overlay.

**Fix**: Override `-0` and `-1` shades across nine accent families (blue, cyan, green, orange, pink, red, teal, violet, yellow) to `rgba(…, 0.15)` / `rgba(…, 0.20)` tints of the mid shade. Removed the duplicate solid-hex definitions from the per-family blocks.

**Verification**: `_root_57h2s_1.backgroundColor` went from `rgb(227,250,252)` to `rgba(21,170,191,0.15)`.

#### 2.A.4 — Fresh runtime probe (post-2.A)

```json
{
  "colorScheme": "dark",
  "probe: light-dark(red, lime)": "rgb(0, 255, 0)",
  "--mantine-primary-color-filled": "#228be6",
  "--mantine-primary-color-filled-hover": "#1c7ed6",
  "--mantine-color-cyan-0": "rgba(21, 170, 191, 0.15)",
  "--mantine-color-red-0": "rgba(250, 82, 82, 0.15)",
  "--mantine-color-yellow-0": "rgba(250, 176, 5, 0.15)",
  "inactiveChatTab.color": "rgb(92, 95, 102)",
  "activeChatTab.borderBottomColor": "rgb(34, 139, 230)",
  "toolCallBanner.bg": "rgba(21, 170, 191, 0.15)"
}
```

---

### Wave 2.B.1 — Library markdown code-block dark override

**Symptom**: Streamdown code blocks inside chat messages rendered with a **light-gray background** (`#A6A7AB`) and near-white text → washed-out, near-unreadable syntax.

**Root cause (this one took a while)**: The offending rule sits inside the library's compiled CSS:
```css
._markdown_1ppbq_1 pre:not([data-streamdown]) {
  background: var(--mantine-color-gray-1);
  …
}
```
And `@bonobo/ui`'s `ColorSchemeContext.tsx:45` inline-sets `--mantine-color-gray-1: #A6A7AB` on `<html>` in dark mode — intended as a **dark-mode text color** (light gray on dark body), but reused by the markdown CSS as a **background**. Inline styles on `<html>` outrank `:root`/`.dark` stylesheet overrides, so redefining `--mantine-color-gray-1` at `:root` has no effect.

**Fix**: Target the markdown rule directly with scoped `!important` overrides (attribute-based, so class-hash churn on library release doesn't break them).

```css
.dark [class*="_markdown_"] [data-streamdown="code-block-body"] pre,
.dark [class*="_markdown_"] [data-streamdown="code-block-body"] {
  background: var(--bonobo-color-dark-6) !important;
  color: var(--bonobo-color-text);
}
.dark [class*="_markdown_"] [data-streamdown="code-block"] {
  background: var(--bonobo-color-dark-7) !important;
  border-color: var(--bonobo-color-dark-4) !important;
}
.dark [class*="_markdown_"] [data-streamdown="code-block-actions"] {
  background: var(--bonobo-color-dark-5) !important;
  border-color: var(--bonobo-color-dark-4) !important;
}
.dark [class*="_markdown_"] pre:not([data-streamdown]),
.dark [class*="_markdown_"] [data-streamdown="inline-code"],
.dark [class*="_markdown_"] code:not(pre code) {
  background: var(--bonobo-color-dark-5) !important;
  color: var(--bonobo-color-text);
}
```

**Verification**: Pre bg `rgb(166,167,171)` → `rgb(26,27,30)`; container bg transparent → `rgb(20,21,23)`; line numbers and syntax tokens legible.

---

### Wave 2.B.2 — `@bonobo/ui@0.7.1` upgrade retires the shim

Published next, `@bonobo/ui@0.7.1` shipped full native `--mantine-color-*` compat in its own CSS: canonical Mantine hex for teal/pink, `rgba()` banner tints for all accent `-0/-1` shades, the `--mantine-primary-color-filled` / `-hover` / `-light` aliases, and the grape → violet remap.

Result: Wave 1 shim + Wave 2.A blocks became **redundant**, and were removed. `src/index.css` dropped from ~150 lines (Wave 2.A peak) to ~75 lines. Four concerns remain:

1. **Base typography** — `html, body { font-family: "Inter", …; background: var(--bonobo-color-body); color: var(--bonobo-color-dark-0); }` (replaces what `@mantine/core/styles.css` used to provide).
2. **Streamdown code-block dark overrides** — still needed (Wave 2.B.1). Library's markdown CSS still uses `--mantine-color-gray-1` as a background, and ColorSchemeContext still inlines it as a light-gray text color.
3. **`color-scheme: dark`** — still needed. The library inline-injects dark-mode tokens but not the CSS `color-scheme` property, so `light-dark()` across all app CSS modules would still pick the wrong branch without this one declaration.
4. **Modal centering fix** — `[class*="_overlay_1f9pz_1"]` + nested `_modal_1f9pz_11`. The library's Modal has `position:relative;top:50%;transform:translateY(-50%)` that fights flex-centering on the overlay; we force flex and neutralize the inline offsets.

Forward contract: **if a stray `--mantine-*` ref ever stops resolving**, the library regressed its compat layer or a new token name was introduced. Add the missing tokens back to a scoped shim in `src/index.css` and file against `@bonobo/ui`.

---

## Verification — full UI back-to-back (2026-04-17)

Headless Playwright regression script (`/tmp/playwright-bonobo-verify.js`) — **6/6 PASS**:

```
✅ PASS  html.colorScheme === "dark" — got "dark"
✅ PASS  All shim tokens resolve — all 44 resolve (pre-2.B.2; post-2.B.2 library serves them)
✅ PASS  --mantine-primary-color-filled === "#228be6"
✅ PASS  Accent -0 shades are translucent (rgba) for dark mode
✅ PASS  No pure-black text on dark ancestor bg — clean
✅ PASS  Streamdown code-block pre has dark bg (not #A6A7AB)
```

Manual walkthrough (Chrome via claude-in-chrome, screenshots captured each):
- Chat tab bar (active + inactive) — ✅ blue accent underline, dim-but-readable inactive labels.
- Right panel tabs — Terminal / Graph / Downloads / Screenshots / Benchmarks / KB / Projects — ✅ all 7 render with active-tab blue accent and legible inactive labels.
- Settings drawer — Local / Toolbox / Agents / KB / General — ✅ all 5 tabs render. Tuning parameters collapsed, VRAM/RAM bar gradient correct, Start button outlined-green, toggles blue-on / off-gray.
- ToolCallInline banners (cyan info / yellow pending / teal done / red error) — ✅ translucent tints in dark app, readable text.
- Chat message code blocks (python, json, bash) — ✅ dark bg (`#1A1B1E`), near-white text, line numbers visible.
- Knowledge Map (Graph tab) — ✅ category dots visible (cyan, orange, pink, teal).
- KB view — ✅ RESEAR/PROJEC/PREF/DECISI/DOC/MEM/TOOLS badges readable, row items legible.
- Projects view — ✅ folder list, active-project blue accent, "Scripts (0) / Conversations (1)" tabs.

## What's next

### Retired (done in Wave 2)

- ~~Review + commit Wave 1 shim~~ — superseded by Wave 2.B.2 library upgrade.
- ~~Spot-check visual panels~~ — done during the back-to-back UI tour.
- ~~File upstream bug about `--mantine-color-text` / `-dimmed` unset~~ — `0.7.1` fixed it.
- ~~Gradual sweep of `--mantine-*` → `--bonobo-*` refs~~ — deprioritized. Library ships full compat now; sweep is cosmetic rename with no functional benefit.

### Still open

1. **Settings drawer stuck on spinner (pre-existing)** — opens but shows loader only when `llama-server` isn't running. Probably `ModelPanel` awaits `/api/llama/status` without a fallback renderer. Needs its own debugging session. *Not a theming issue.*
2. **Terminal WebSocket error at boot (pre-existing)** — `services/terminalService.ts:37` logs repeatedly when the backend terminal WS endpoint is unreachable. Console noise + flashing `[Connection closed]` banner on fresh loads. Gate on ready-state. *Not a theming issue.*
3. **Library-side: ship `color-scheme: dark` with `.dark` class** — the host currently papers over this. Once the library declares `color-scheme: dark` inside its own `.dark {}` block (or in `ColorSchemeContext` via `root.style.colorScheme`), the single line in `src/index.css` can be retired.
4. **Library-side: don't use `--mantine-color-gray-1` as a background** — markdown CSS should switch to a semantic token that doesn't double as a text color in dark mode (e.g. `var(--bonobo-surface-hover)` or a new `--bonobo-surface-code-block`). Until then, the Wave 2.B.1 overrides in `src/index.css` are load-bearing.
5. **Library-side: Modal centering** — the inline `position:relative;top:50%;transform:translateY(-50%)` on `_modal_1f9pz_11` fights the overlay's flex centering. Fix in library; remove the override from `src/index.css` once landed.

Items 3-5 are low-priority — the host-side overrides are small, documented, and don't block any work.

---

## Runbook for reproducing / re-validating

If someone needs to double-check this fix:

```bash
# 1. Start dev
cd ~/bonobo-terminal
bun run dev   # or: bun run dev:client for frontend only

# 2. Open http://localhost:5173 in a browser with devtools open

# 3. In devtools console, probe key tokens:
const cs = getComputedStyle(document.documentElement);
["text","dimmed","white","default","blue-5","cyan-4","green-5","orange-5","pink-5","red-6","teal-5","violet-5","yellow-5","grape-5"]
  .forEach(t => console.log(t, cs.getPropertyValue(`--mantine-color-${t}`).trim()));

# 4. Expected: every token prints a hex value. No "(unset)".

# 5. Check body font:
getComputedStyle(document.body).fontFamily
# Expected: "Inter, system-ui, -apple-system, …"  (not "Times New Roman")
```

---

## Appendix: why not just sweep everything?

A "pure" sweep (`--mantine-color-*` → `--bonobo-color-*` everywhere, delete shim) was tempting but rejected because:

1. **Hex values differ under the same name** — `--mantine-color-gray-5` resolves to `#2C2D30` (dark-mode override) but `--bonobo-color-gray-5` is `#adb5bd` (light-bluish gray). A naive rename would invert surfaces, turning dark backgrounds into light ones.
2. **Most accent tokens are unset at `:root`** — so there's no resolvable hex to compare against, and no 1:1 rename is meaningful. The shim has to *define* those values somewhere; renaming alone doesn't fix them.
3. **Visual drift risk for a cosmetic rename** — the regression was about *correctness*, not *token naming*. Once the shim makes tokens resolve, the codebase works. Renaming becomes low-priority hygiene.

The chosen approach (comprehensive shim + safe `gray → dark` rename) delivers the correctness win with zero visual drift and sets up further sweeps as opt-in cleanups.
