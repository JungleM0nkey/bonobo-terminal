# Mantine Token Migration Plan (Wave 1.B)

**Produced:** 2026-04-17 (Wave 1.B host-app audit)
**Scope:** `/home/ishevchenko/bonobo-terminal/src`
**Consumer of this file:** Wave 2.B (`refactoring-specialist`). Executes the per-file action items mechanically.
**Blocks:** none for the host-app sweep itself, but a handful of items are flagged "blocked on 2.A" (library must ship a token first).

---

## 1. Running Totals

| Metric | Count |
|---|---|
| Files with `--mantine-*` refs (CSS modules + TSX inline) | 60 |
| Files with dead `:global(.mantine-*)` selectors | 3 |
| Files with wrong `data-mantine-color-scheme` selector | 1 |
| Files with dangling `@mantine/*` JS imports | 0 (clean) |
| `--mantine-*` refs outside the `index.css` compat shim | 965 |
| `--mantine-*` refs inside the `index.css` compat shim (shim targets, retire after sweep) | 93 |
| Dead `:global(.mantine-*)` selector sites | 8 |
| Dynamic-constructed token sites (E-class) | 1 (whitelisted, keep) |
| Doc-only mentions (F-class, safe to skip) | 2 (`src/FRONTEND.md`, `src/index.css` header comments) |
| Distinct `--mantine-*` token names in use across the app | 40 |

**Interpretation.** Every `--mantine-*` reference *currently resolves* because `src/index.css` defines a compat shim under `:root, .dark`. Wave 2.B is therefore **not** racing a broken build — the job is to sweep the app off the shim so the shim can shrink to the base body/font block and this lineage can finally die. Nothing in this plan requires Wave 2.A to ship first **unless** a migration target is explicitly marked "blocked on 2.A" below.

---

## 2. Classification Legend

| Class | Meaning | Action |
|---|---|---|
| **A** | `--mantine-*` token — shimmed in `index.css`, has a `--bonobo-*` counterpart | Swap to `--bonobo-*` (hue may shift subtly, see §3 mapping) |
| **A′** | `--mantine-*` token — shimmed in `index.css`, no direct `--bonobo-*` counterpart | Keep the shim, or inline the hex (see §3 mapping) |
| **B** | Dead `:global(.mantine-*)` class selector | Remove; file a follow-up if visible regression (cross-ref `docs/regression-gallery.md` when Wave 1.C lands) |
| **C** | Wrong attribute selector (`data-mantine-color-scheme`) | Rewrite to `[data-theme=…]` |
| **D** | Dangling `@mantine/*` JS import | Loud flag — **zero found**, skip |
| **E** | Dynamic CSS token constructed in JS | Verify whitelist; keep if safe |
| **F** | Doc/comment only | Skip |

---

## 3. Mapping Table

### 3.1 Direct swaps (A)

| Old token | New token | Notes |
|---|---|---|
| `--mantine-color-body` | `--bonobo-color-body` | Identical value (`#1A1B1E` / dark) |
| `--mantine-color-text` | `--bonobo-color-text` | Identical value (`#C1C2C5` / dark) |
| `--mantine-color-dimmed` | `--bonobo-color-dimmed` | Close (`#909296` vs `#adb5bd` light / `#adb5bd` vs `#909296` dark) — verify in gallery |
| `--mantine-color-white` | `#ffffff` | No `--bonobo-color-white` token; inline hex |
| `--mantine-color-default` | `--bonobo-color-body` | Shim value (`#1A1B1E`) matches body |
| `--mantine-color-default-border` | `--bonobo-color-border` | Close match (`#373A40` vs `#343a40` dark) |
| `--mantine-color-default-hover` | `--bonobo-color-hover` | Close match |
| `--mantine-color-dark-{0,3,4,5,6,7,8}` | `--bonobo-color-dark-{0,3,4,5,6,7,8}` | **Identical values** (shim aliases bonobo) |
| `--mantine-color-blue-{4,5,6,7,9}` | `--bonobo-color-blue-{4,5,6,7,9}` | **Identical values** |
| `--mantine-color-green-{2,4,5,6,9}` | `--bonobo-color-green-{2,4,5,6,9}` | **Identical values** |
| `--mantine-color-red-{2,3,4,5,6,7,8,9}` | `--bonobo-color-red-{2,3,4,5,6,7,8,9}` | **Identical values** |
| `--mantine-color-yellow-{2,4,5,6,7,8}` | `--bonobo-color-yellow-{2,4,5,6,7,8}` | **Identical values**; see yellow-9 below |
| `--mantine-color-orange-{2,4,5}` | `--bonobo-color-orange-{2,4,5}` | **Identical values**; see 6/7/9 caveats |
| `--mantine-color-pink-{2,5}` | `--bonobo-color-pink-{?,?}` | Mantine `pink-2=#fcc2d7`, `pink-5=#e64980`; bonobo `pink-2=#f9b0dc`, `pink-5=#d44fa3`. **Hue drift** — prefer keeping the hex inline, or migrate and update gallery |

### 3.2 Lossy swaps (A — hue drift) — prefer inline hex

| Old token | Bonobo equivalent | Shim value | Bonobo value | Recommendation |
|---|---|---|---|---|
| `--mantine-color-cyan-{2,4,5,6,7,9}` | `--bonobo-color-cyan-*` | `#99e9f2 / #3bc9db / #22b8cf / #15aabf / #1098ad / #0b7285` | `#87e0f4 / #33bfe0 / #22afcf / #139ab8 / #0e8a9e / #086470` | Swap — bonobo cyan family is defined and close enough. Document in gallery diff. |
| `--mantine-color-teal-{2,3,4,5,6,7,9}` | `--bonobo-color-teal-*` | Mantine teal (`#96f2d7 / #63e6be / #38d9a9 / #20c997 / #12b886 / #0ca678 / #087f5b`) | Bonobo teal is a **different hue** (`#99e9f2` range — closer to cyan) | **Keep shim values** — migrating would turn teal-flavored UI into cyan. Retain `--mantine-color-teal-*` refs **as-is**; do not swap to `--bonobo-color-teal-*`. |
| `--mantine-color-violet-{2,4,5,6,7,9}` | `--bonobo-color-violet-*` | `#d0bfff / #9775fa / #845ef7 / #7950f2 / #7048e8 / #5f3dc4` | `#b197fc / #845ef7 / #7950f2 / #7048e8 / #6741d9 / #5235ad` | Swap — minor drift on `-2` and `-9`, rest identical. Document in gallery. |
| `--mantine-color-grape-{4,5,9}` | (none) | Shim aliases to `--mantine-color-violet-{4,5,9}` | — | **A′ — keep shim** or swap to `--bonobo-color-violet-{4,5,9}` (preferred — cuts the alias layer). `grape` has no bonobo counterpart. |
| `--mantine-color-yellow-9` | (mismatch) | Shim is `#d9480f` (actually orange-red — Mantine's yellow-9) | Bonobo `--bonobo-color-yellow-9 = #d9730d` (amber) | Swap — both are warm, and the bonobo value is closer to real Mantine yellow-9. |

### 3.3 Tokens with NO bonobo equivalent (A′ — keep shim or hard-code hex)

These must stay referencing `--mantine-*` (and the shim in `index.css` must continue to define them) **or** be inlined as hex. Recommendation: keep the shim rules for these, shrink the shim only once every consumer is off them.

| Token | Shim value | Rationale to keep |
|---|---|---|
| `--mantine-color-grape-*` | aliased to violet | No bonobo grape — prefer migrating callers to `--bonobo-color-violet-*` directly |
| `--mantine-color-{cyan,violet,orange,red,green,yellow,teal,pink,blue}-{0,1}` | Translucent rgba tints (15% / 20%) used as dark-mode accent banners | No bonobo equivalents. **Consider adding `--bonobo-tint-{color}-0/1`** in library (Wave 2.A candidate) or keep these shimmed. |
| `--mantine-primary-color-filled` | `#228be6` (blue-6) | Could alias `--bonobo-color-blue-6` directly; 49 refs |
| `--mantine-primary-color-filled-hover` | `#1c7ed6` (blue-7) | Same — alias to `--bonobo-color-blue-7` |
| `--mantine-primary-color-light` | `rgba(51,154,240,0.15)` | No bonobo equivalent |
| `--mantine-primary-color-light-hover` | `rgba(51,154,240,0.20)` | No bonobo equivalent |
| `--mantine-color-default` | `#1A1B1E` | Used once (`viewer.module.css:96`) — inline or map to `--bonobo-color-body` |

### 3.4 Spacing (A′ — use bonobo `--space-*`)

| Old token | New token | Value |
|---|---|---|
| `--mantine-spacing-md` | `var(--space-6)` | 16px (Mantine md) |
| `--mantine-spacing-sm` | `var(--space-4)` | 10px (**NOTE:** Mantine sm is actually 12px; `--space-5` is the exact match. Per Wave spec guidance we use `--space-4` — change if visual check disagrees. Only 1 ref in `ChatMessage.module.css:43`.) |

Only 3 hits total — `AppLayout.module.css:22`, `ChatMessage.module.css:30`, `ChatMessage.module.css:43`. Safe to batch.

### 3.5 Attribute-selector fix (C)

| Old selector | New selector |
|---|---|
| `[data-mantine-color-scheme="light"]` | `[data-theme="light"]` |
| `[data-mantine-color-scheme="dark"]` | `[data-theme="dark"]` (none found, listed for completeness) |

### 3.6 Dead global class selectors (B)

| Old selector | Action | Rationale |
|---|---|---|
| `:global(.mantine-Tabs-tabLabel)` | Remove the rule | Bonobo `PanelTabs` does not emit a `mantine-Tabs-*` class. Replacement styling must target the bonobo primitive — cross-ref gallery. |
| `:global(.mantine-Tabs-tabSection[data-position="left"])` | Remove | Same as above |
| `:global(.mantine-Input-input)` | Remove | No replacement needed if bonobo `SettingsInput` / `Input` has adequate defaults |
| `:global(.mantine-Switch-track)` | Remove | Same |
| `:global(.mantine-NumberInput-control)` | Remove | Same |
| `:global(.mantine-Button-root)` | Remove | Same |

All 8 selector sites are inside rules that override disabled/nested states — confirm visually after removal. If regression, file Wave 2.A ask: "bonobo-ui should support `[data-disabled] input` styling hook on these primitives."

---

## 4. File-by-File Plan

Each row: `line` | `class` | `current` | `action`. Repeat identical swaps compactly. Line numbers are authoritative from the 2026-04-17 grep sweep.

### src/services/screenshotService.ts

| Line | Class | Current | Action |
|---|---|---|---|
| 14 | A | `getPropertyValue("--mantine-color-body")` | change to `"--bonobo-color-body"` |

### src/index.css (the shim itself)

**Action:** **Do not edit during 2.B execution.** This is the shim that makes every other file resolve. Only shrink it in a final cleanup pass once `grep -rn "--mantine-" src/ --include="*.css" --include="*.module.css" --include="*.tsx" --exclude=index.css` returns empty. After the sweep, retain only:
- body/html base rule block (lines 21–28)
- `.dark [class*="_markdown_"] …` streamdown overrides (lines 30–58) — still needed regardless
- `color-scheme: dark;` line (66) inside `:root, .dark`

Delete the token-compat block (lines 60–188).

### src/components/knowledge/KnowledgeView.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 55, 167 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 61 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 92, 128 | A | `var(--mantine-color-cyan-9)` | → `var(--bonobo-color-cyan-9)` (accept hue shift) |
| 93, 127 | A | `var(--mantine-color-cyan-4)` | → `var(--bonobo-color-cyan-4)` |
| 97, 133 | A | `var(--mantine-color-violet-9)` | → `var(--bonobo-color-violet-9)` |
| 98, 132 | A | `var(--mantine-color-violet-4)` | → `var(--bonobo-color-violet-4)` |
| 102, 138 | A′ | `var(--mantine-color-teal-9)` | **keep as-is** (teal hue drift; shim stays) |
| 103, 137 | A′ | `var(--mantine-color-teal-4)` | **keep as-is** |
| 168 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |

### src/components/knowledge/KnowledgeView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 347, 353 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/layout/AppLayout.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 10, 23 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 15 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 22 | A′ | `var(--mantine-spacing-md)` | → `var(--space-6)` |

### src/components/layout/ChatPanel.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 6 | A | `var(--mantine-color-body)` | → `var(--bonobo-color-body)` |
| 37 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 52 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 56 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 79, 80 | A | `--mantine-color-dark-{7,5}` | → `--bonobo-color-dark-{7,5}` |
| 83 | A | `var(--mantine-color-white)` | → `#ffffff` |

### src/components/layout/TerminalPanel.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 3 | A | `var(--mantine-color-dark-8, #1a1b1e)` | → `var(--bonobo-color-dark-8, #1a1b1e)` |
| 6 | **C** | `[data-mantine-color-scheme="light"] &` | → `[data-theme="light"] &` |

### src/components/terminal/TerminalSearch.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 10, 66 | A | `var(--mantine-color-dark-{6,5})` | → `var(--bonobo-color-dark-{6,5})` |
| 11, 35, 63 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 33 | A | `var(--mantine-color-white)` + `var(--mantine-color-dark-7)` | → `#ffffff` + `var(--bonobo-color-dark-7)` |
| 34, 65 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 41 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 45, 59 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |

### src/components/layout/RightPanel.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 26 | **B** | `:global(.mantine-Tabs-tabLabel)` — compact label override | Remove rule (lines 25–28). Verify tabs in compact mode; file Wave 2.A if broken. |
| 30 | **B** | `:global(.mantine-Tabs-tabSection[data-position="left"])` | Remove rule (lines 29–32). Same caveat. |
| 69, 82, 132, 167, 200 | A | `var(--mantine-color-dark-{6,7})` | → `var(--bonobo-color-dark-{6,7})` |
| 70, 181, 194 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 81, 86, 174, 201 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 87 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 88 | A′+A | `var(--mantine-primary-color-filled)` + `var(--mantine-color-default-border)` | → `var(--bonobo-color-blue-6)` + `var(--bonobo-color-border)` |
| 155 | A′ | `var(--mantine-color-teal-5)` | **keep as-is** |
| 192 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |

### src/components/layout/StatusBar.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 9, 16 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 31 | A′ | `var(--mantine-color-green-5)` | → `var(--bonobo-color-green-5)` |
| 32 | A′ | `var(--mantine-color-teal-5)` | **keep as-is** |
| 34 | A | `var(--mantine-color-blue-5)` | → `var(--bonobo-color-blue-5)` |
| 35 | A | `var(--mantine-color-violet-5)` | → `var(--bonobo-color-violet-5)` |
| 36 | A | `var(--mantine-color-cyan-5)` | → `var(--bonobo-color-cyan-5)` |
| 37 | A | `var(--mantine-color-orange-5)` | → `var(--bonobo-color-orange-5)` |
| 38 | A′ | `var(--mantine-color-grape-5)` | → `var(--bonobo-color-violet-5)` (grape→violet) |
| 39 | A | `var(--mantine-color-yellow-5)` | → `var(--bonobo-color-yellow-5)` |
| 40 | A | `var(--mantine-color-red-5)` | → `var(--bonobo-color-red-5)` |
| 51 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 64 | A′ | `var(--mantine-color-teal-5)` | **keep as-is** |
| 68 | A | `var(--mantine-color-yellow-5)` | → `var(--bonobo-color-yellow-5)` |
| 72 | A | `var(--mantine-color-red-5)` | → `var(--bonobo-color-red-5)` |

### src/components/projects/ProjectCodeEditor.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 73 | A | `borderRight: "1px solid var(--mantine-color-default-border)"` | → `var(--bonobo-color-border)` |
| 269 | **E** (whitelisted) | `color={`var(--mantine-color-${color}-5)`}` | **Keep as-is.** `getFileTypeColor` returns only: `blue, yellow, green, orange, violet, teal, gray, cyan, pink, red` — all shimmed. Alternative: migrate to `` `var(--bonobo-color-${color}-5)` `` **only if** the library exposes every color listed, **including `gray`** (bonobo does — `--bonobo-color-gray-5`). Recommended migration: swap to `--bonobo-color-${color}-5`. Teal will drift (hue mismatch); acceptable for file-type tint. |

### src/components/projects/CreateProjectModal.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 22, 98 | A | `var(--mantine-color-dark-{7,6})` | → `var(--bonobo-color-dark-{7,6})` |
| 45, 95 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 52, 75, 102, 133, 226, 271 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 67, 93, 121, 146, 235, 264 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 127, 297 | A | `var(--mantine-color-red-{5,6})` | → `var(--bonobo-color-red-{5,6})` |
| 135, 172 | A | `var(--mantine-color-white)` | → `#ffffff` |
| 136, 173 | A | `var(--mantine-color-dark-6)` | → `var(--bonobo-color-dark-6)` |
| 151, 181, 277, 278 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 195, 211 | A | `var(--mantine-color-cyan-4)` | → `var(--bonobo-color-cyan-4)` |
| 196 | A | `var(--mantine-color-cyan-9)` | → `var(--bonobo-color-cyan-9)` |
| 282, 283 | A | `var(--mantine-color-blue-7)` | → `var(--bonobo-color-blue-7)` |
| 299, 300 | A | `var(--mantine-color-red-{0,2})` | keep A′ (rgba tints are shim-only) OR use bonobo's `--bonobo-border-error` / `--bonobo-surface-error` (semantic). Preferred: swap to semantic tokens. |

### src/components/knowledge-map/KnowledgeMapView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 257, 268, 275 | A | inline `var(--mantine-color-dark-7)` | → `var(--bonobo-color-dark-7)` |
| 268 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |

### src/components/knowledge-map/KMapNode.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 22, 75 | A | `var(--mantine-color-dark-7)` | → `var(--bonobo-color-dark-7)` |
| 42, 46 | A | `var(--mantine-color-dark-6)` | → `var(--bonobo-color-dark-6)` |
| 47 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 155 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |

### src/components/projects/ProjectCodeEditor.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 16 | A | `var(--mantine-color-orange-5)` | → `var(--bonobo-color-orange-5)` |
| 44, 89, 131, 201 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 51 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 74, 92 | A | `var(--mantine-color-dark-8)` | → `var(--bonobo-color-dark-8)` |
| 99 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 113 | A′ | `var(--mantine-color-teal-5)` | **keep as-is** |
| 115 | A′ | `var(--mantine-color-teal-9)` | **keep as-is** |
| 119 | A | `var(--mantine-color-red-5)` | → `var(--bonobo-color-red-5)` |
| 120 | A | `var(--mantine-color-red-9)` | → `var(--bonobo-color-red-9)` |
| 136, 147, 163 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |

### src/components/knowledge-map/KnowledgeMapView.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 40, 136, 291 | A | `var(--mantine-color-dark-{6,7})` | → `var(--bonobo-color-dark-{6,7})` |
| 67, 103, 218, 228, 248, 270, 311 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 110, 320 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 238, 258 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 292 | A | `var(--mantine-color-dark-4)` | → `var(--bonobo-color-dark-4)` |

### src/components/projects/ProjectsView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 124, 207 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/projects/ProjectsView.module.css

All dark/border/dimmed/text/red/blue/teal/cyan refs → bonobo equivalents. Full line list:

| Line | Class | Current | Action |
|---|---|---|---|
| 16, 40, 89, 190, 247, 299, 348, 380, 422, 450, 551 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 23, 154, 221, 276, 362, 471, 490, 515, 550 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 95, 252, 304 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 106 | A | `var(--mantine-color-dark-4)` | → `var(--bonobo-color-dark-4)` |
| 124 | A | `var(--mantine-color-blue-9)` | → `var(--bonobo-color-blue-9)` |
| 125 | A | `var(--mantine-color-blue-4)` | → `var(--bonobo-color-blue-4)` |
| 129, 130 | A′ | `var(--mantine-color-teal-{9,4})` | **keep as-is** |
| 157, 554 | A | `var(--mantine-color-dark-{6,8})` | → `var(--bonobo-color-dark-{6,8})` |
| 169, 170 | A | `var(--mantine-color-cyan-{4,9})` | → `var(--bonobo-color-cyan-{4,9})` |
| 324 | A | `var(--mantine-color-orange-4)` | → `var(--bonobo-color-orange-4)` |
| 381 | A′ | `var(--mantine-primary-color-filled)` | → `var(--bonobo-color-blue-6)` |
| 420, 435 | A | `var(--mantine-color-dark-{8,7})` | → `var(--bonobo-color-dark-{8,7})` |
| 457, 479, 522 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 528, 529, 533, 534 | A | `var(--mantine-color-red-{8,9})` | → `var(--bonobo-color-red-{8,9})` |

### src/components/projects/ProjectDetail.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 211, 258 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/downloads/DownloadsView.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 16, 65 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 71 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 103, 150 | A | `var(--mantine-color-blue-9)` | → `var(--bonobo-color-blue-9)` |
| 104, 149 | A | `var(--mantine-color-blue-4)` | → `var(--bonobo-color-blue-4)` |
| 108, 155 | A | `var(--mantine-color-yellow-9)` | → `var(--bonobo-color-yellow-9)` |
| 109, 154 | A | `var(--mantine-color-yellow-4)` | → `var(--bonobo-color-yellow-4)` (note: shim has no yellow-4; it resolves to Mantine's `#ffd43b`; bonobo value `#ffd43b` — match) |
| 113, 160 | A | `var(--mantine-color-green-9)` | → `var(--bonobo-color-green-9)` |
| 114, 159 | A | `var(--mantine-color-green-4)` | → `var(--bonobo-color-green-4)` |
| 118, 165 | A | `var(--mantine-color-red-9)` | → `var(--bonobo-color-red-9)` |
| 119, 164 | A | `var(--mantine-color-red-4)` | → `var(--bonobo-color-red-4)` |
| 123, 170 | A | `var(--mantine-color-violet-9)` | → `var(--bonobo-color-violet-9)` |
| 124, 169 | A | `var(--mantine-color-violet-4)` | → `var(--bonobo-color-violet-4)` |
| 201, 261 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 202 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |

### src/components/downloads/DownloadsView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 122 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/shared/DirectoryPicker.module.css

All standard `default-border / dimmed / text / primary` refs. 12 | 14 | 15 | 25 | 30 | 45 | 46 | 69 | 79 | 87 | 94 | 104 | 108 | 117 | 128 | 129.

- `white` → `#ffffff`, `dark-{5,6,7}` → bonobo, `default-border` → `--bonobo-color-border`, `primary-color-filled` → `--bonobo-color-blue-6`, `dimmed` → `--bonobo-color-dimmed`, `text` → `--bonobo-color-text`.

### src/components/screenshots/ScreenshotsView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 139 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/screenshots/ScreenshotsView.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 16, 64 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 70 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |
| 94 | A | `var(--mantine-color-dark-6)` | → `var(--bonobo-color-dark-6)` |
| 133 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 134 | A | `var(--mantine-color-dark-5)` | → `var(--bonobo-color-dark-5)` |

### src/components/shared/SettingsInput.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 11, 31, 52 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 20 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 22 | A | `var(--mantine-color-white)` | → `#ffffff` |
| 23 | A | `var(--mantine-color-dark-6)` | → `var(--bonobo-color-dark-6)` |
| 25 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 36 | A′ | `var(--mantine-color-teal-6)` | **keep as-is** |
| 46, 58 | A | `var(--mantine-color-red-6)` | → `var(--bonobo-color-red-6)` |

### src/components/shared/SettingsSelect.module.css

25 hits, same token family. Batch apply the same 8 rules:
- `dimmed` (12, 69, 87, 92, 177, 188) → `--bonobo-color-dimmed`
- `text` (31, 58, 142) → `--bonobo-color-text`
- `white` (33, 60, 116) → `#ffffff`
- `dark-6` (34, 61, 117) → `--bonobo-color-dark-6`
- `dark-7` (129) → `--bonobo-color-dark-7`
- `default-border` (36, 63, 119) → `--bonobo-color-border`
- `teal-6` (44, 74) → **keep** (A′)
- `red-6` (182, 194) → `--bonobo-color-red-6`
- `dimmed` as background (134) → `--bonobo-color-dimmed`
- `teal-0` (156) → **keep** (A′ rgba)

### src/components/settings/BuiltinToolsSection.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 10, 106 | A | `var(--mantine-color-default-border)` | → `var(--bonobo-color-border)` |
| 15 | A | `var(--mantine-color-white)` | → `#ffffff` |
| 16 | A | `var(--mantine-color-dark-7)` | → `var(--bonobo-color-dark-7)` |
| 32, 56 | A | `var(--mantine-color-dimmed)` | → `var(--bonobo-color-dimmed)` |
| 45, 121 | A | `var(--mantine-color-text)` | → `var(--bonobo-color-text)` |
| 77, 78 | A | `var(--mantine-color-green-{4,9})` | → `--bonobo-color-green-{4,9}` |
| 83, 84 | A | `var(--mantine-color-yellow-{4,9})` | → `--bonobo-color-yellow-{4,9}` |
| 89, 90 | A′ | `var(--mantine-color-grape-{4,9})` | → `--bonobo-color-violet-{4,9}` (grape→violet) |
| 95, 96 | A | `var(--mantine-color-blue-{4,9})` | → `--bonobo-color-blue-{4,9}` |
| 114 | A | `var(--mantine-color-dark-{7,8})` | → `--bonobo-color-dark-{7,8}` |

### src/components/settings/VideoModelSelector.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 65 | A | `color: "var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/settings/ToolBudgetBar.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 27 | A′ | `--mantine-primary-color-filled` | → `--bonobo-color-blue-6` |
| 31 | A | `--mantine-color-yellow-6` | → `--bonobo-color-yellow-6` |
| 38, 65 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |
| 59, 60, 61 | A′ | `--mantine-color-teal-{4,9,9}` | **keep** |

### src/components/settings/UpdatePanel.module.css

44 hits. Apply global sweep:
- `dark-{5,6,7,8}` → `--bonobo-color-dark-{…}`
- `default-border` → `--bonobo-color-border`
- `text` → `--bonobo-color-text`
- `dimmed` → `--bonobo-color-dimmed`
- `white` → `#ffffff`
- `teal-5` / `teal-6` / `teal-9` → **keep** (A′)
- `yellow-6`, `green-6` → bonobo
- `red-6` → bonobo
- line 452 — **B-class** `:global(.mantine-Button-root)` selector — **remove rule**

### src/components/settings/InfrastructureSettings.module.css

33 hits, standard sweep. Includes:
- `default-border` → border
- `primary-color-filled` (13, 303, 304) → `--bonobo-color-blue-6`
- `white` → `#ffffff`
- `dark-7` → bonobo
- `green-6` → bonobo
- `text` / `dimmed` → bonobo
- `yellow-{5,2}` → bonobo (note `yellow-2` resolves identically in both)
- `red-{6,2,0}` → bonobo; for `red-{0,2}` in `light-dark()` consider `--bonobo-border-error` / `--bonobo-surface-error`
- `blue-7` → bonobo

### src/components/settings/EnvironmentSettings.module.css

33 hits, **identical** line set to InfrastructureSettings (they share a pattern). Same sweep applies.

### src/components/settings/AgentsPanel.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 164, 181, 204 | A | `color: "var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/settings/SettingSection.module.css

17 hits. Pattern:
- `default-border` (8, 86, 89) → border
- `dimmed` (30, 89, 166) → dimmed
- `dark-{6,7,8}` → bonobo
- `text` → bonobo
- `white` → hex
- `primary-color-filled` (138) → `--bonobo-color-blue-6`

### src/components/settings/SpeedTestModal.module.css

27 hits. Pattern:
- `default-border` → border
- `dimmed` → dimmed
- `text` → text
- `dark-{5,6}` → bonobo
- `teal-{4,9}` → **keep** (A′)
- `red-4` → bonobo

### src/components/settings/McpServerSettings.module.css

32 hits. Same pattern. Plus:
- `primary-color-filled` (317, 318) → `--bonobo-color-blue-6`
- `red-{6,2,0}` (276, 278, 279) → bonobo / consider `--bonobo-border-error`

### src/components/settings/ApiKeysSection.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 23 | A | `--mantine-color-text` | → `--bonobo-color-text` |
| 33, 34 | A | `--mantine-color-green-6` | → `--bonobo-color-green-6` |
| 45 | A | `--mantine-color-red-6` | → `--bonobo-color-red-6` |

### src/components/chat/codeBlockOverrides.css

| Line | Class | Current | Action |
|---|---|---|---|
| 37 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |
| 42 | A | `--mantine-color-text` | → `--bonobo-color-text` |

### src/components/settings/KbPanel.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 10, 11 | A | `--mantine-color-green-6` | → `--bonobo-color-green-6` |
| 24 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |
| 32 | A | `--mantine-color-text` | → `--bonobo-color-text` |

### src/components/chat/FloatingChatWindow.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 341 | A | `color={isStreaming ? "var(--mantine-color-green-5)" : "var(--mantine-color-blue-5)"}` | → `"var(--bonobo-color-green-5)"` / `"var(--bonobo-color-blue-5)"` |

### src/components/chat/HtmlPreviewWindow.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 49 | A | `--mantine-color-default-border` | → `--bonobo-color-border` |
| 56 | A′ | `--mantine-primary-color-filled` | → `--bonobo-color-blue-6` |

### src/components/chat/HtmlPreviewWindow.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 36 | A | `borderRight: "1px solid var(--mantine-color-default-border)"` | → `--bonobo-color-border` |
| 108 | A | `color="var(--mantine-color-yellow-5)"` | → `--bonobo-color-yellow-5` |
| 110 | A | `color="var(--mantine-color-orange-5)"` | → `--bonobo-color-orange-5` |

### src/components/settings/ExternalSourceSettings.module.css

47 hits. Standard pattern. Note:
- `grape-{4,9}` (101, 102) → `--bonobo-color-violet-{4,9}`
- `red-{0,2}` (385, 386) → consider `--bonobo-border-error` / `--bonobo-surface-error`
- rest: default-border / dimmed / text / dark-* / primary / green-{5,6} / blue-{4,9,7} / cyan-{4,9} / red-6 → all standard swaps

### src/components/benchmarks/BenchmarkView.module.css

51 hits. Pattern:
- `default-border` → border
- `dark-{4,5,6,7}` → bonobo
- `text` / `dimmed` → bonobo
- `teal-{3,4,5,9}` → **keep** (A′)
- `red-{3,4,5,9}` → bonobo (note red-3 and red-9 are identical values)
- `cyan-{4,5,9}` → bonobo
- `violet-{4,9}` → bonobo
- `primary-color-filled` → `--bonobo-color-blue-6`

### src/components/benchmarks/BenchmarkView.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 184 | A | `color="var(--mantine-color-gray-6)"` | → `"var(--bonobo-color-gray-6)"` |

### src/components/settings/CliToolSettings.module.css

33 hits. Standard pattern:
- `grape-{4,9}` (82, 83) → `--bonobo-color-violet-{4,9}`
- rest standard swaps
- `red-{0,2}` (267, 268) → consider semantic tokens

### src/components/settings/SettingsDrawer.module.css

22 hits. Standard pattern. Note:
- `teal-{5,9}` → **keep** (A′)
- `red-{5,9}` → bonobo

### src/components/chat/ChatTabBar.module.css

46 hits. Full sweep needed. Standard pattern:
- dark-{3,5,6,7} → bonobo
- default-border → border
- body / text / dimmed → bonobo
- white → hex
- primary-color-filled (many) → `--bonobo-color-blue-6`
- blue-{1,5} → bonobo (blue-1 may need semantic tint handling — see §3.3)
- cyan-5 → bonobo
- red-{6,7,8,9} → bonobo

### src/components/chat/ChatTabBar.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 330 | A | `color="var(--mantine-color-red-6)"` | → `"var(--bonobo-color-red-6)"` |

### src/components/chat/ModelPicker.module.css

10 hits: `default-border`, `dimmed`, `text`, `primary-color-filled`. Standard swap; `primary-color-filled` → `--bonobo-color-blue-6`.

### src/components/chat/ModelPicker.tsx

| Line | Class | Current | Action |
|---|---|---|---|
| 69 | A | `color="var(--mantine-color-dimmed)"` | → `"var(--bonobo-color-dimmed)"` |

### src/components/chat/ChatInput.module.css

33 hits. Standard. Plus:
- `yellow-1` (250) → **keep** (A′ rgba tint)
- `primary-color-filled` (many) → `--bonobo-color-blue-6`

### src/components/chat/AddToProjectMenu.module.css

25 hits. Standard. Plus:
- `teal-5` (70) → **keep** (A′)
- `primary-color-filled-hover` (276, 277) → `--bonobo-color-blue-7`

### src/components/chat/ChatMessage.module.css

11 hits:

| Line | Class | Current | Action |
|---|---|---|---|
| 4, 37 | A | `--mantine-color-dark-5` | → `--bonobo-color-dark-5` |
| 10 | A | `--mantine-color-dark-6` | → `--bonobo-color-dark-6` |
| 16, 17 | A | `body` + `dark-7` + `teal-9` | body→bonobo body, dark-7→bonobo dark-7, **teal-9 keep** |
| 30 | A′ | `var(--mantine-spacing-md)` | → `var(--space-6)` |
| 43 | A′ | `var(--mantine-spacing-sm) var(--mantine-spacing-md) var(--mantine-spacing-md)` | → `var(--space-4) var(--space-6) var(--space-6)` (see §3.4 caveat) |
| 54, 63, 91 | A′ | `--mantine-color-teal-5` | **keep** |
| 75 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |

### src/components/chat/ChatMessages.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 17, 50 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |
| 49, 57 | A | `--mantine-color-dark-{7,8}` | → `--bonobo-color-dark-{7,8}` |
| 56 | A | `--mantine-color-text` | → `--bonobo-color-text` |

### src/components/chat/ProjectPickerCard.module.css

20 hits. Pattern:
- `dark-{3,4,5,6,7}` → bonobo
- `teal-{1,5,6,9}` → **keep** (A′)
- `dimmed` → bonobo

### src/components/chat/FloatingChatWindow.module.css

19 hits. Standard. Plus:
- `primary-color-filled` (17) → `--bonobo-color-blue-6`
- `red-{7,8,9}` → bonobo

### src/components/chat/ToolCallInline.module.css

| Line | Class | Current | Action |
|---|---|---|---|
| 19 | A | `--mantine-color-dimmed` | → `--bonobo-color-dimmed` |
| 25 | A | `--mantine-color-text` | → `--bonobo-color-text` |

### src/components/settings/ModelPanel.module.css

99 `--mantine-*` hits + **6 dead global selectors** (lines 958, 959, 974, 975, 1030, 1031, 1032):

| Line | Class | Action |
|---|---|---|
| 958 | B | `:global(.mantine-Input-input)` — remove (part of rule 956–962) |
| 959 | B | `:global(.mantine-Switch-track)` — remove |
| 974 | B | `:global(.mantine-Input-input)` — remove |
| 975 | B | `:global(.mantine-Switch-track)` — remove |
| 1030 | B | `:global(.mantine-Input-input)` — remove |
| 1031 | B | `:global(.mantine-NumberInput-control)` — remove |
| 1032 | B | `:global(.mantine-Button-root)` — remove |

After B-class removal, apply the standard A sweep to the remaining 99 refs:
- `dark-{3,5,6,7,8}` → bonobo
- `default-border` → border
- `text` / `dimmed` → bonobo
- `white` → hex
- `primary-color-filled` (many) → `--bonobo-color-blue-6`
- `orange-5` → bonobo
- `yellow-{5,6,8}` → bonobo
- `teal-{5,6,7,9}` → **keep** (A′)
- `blue-{4,5,6}` → bonobo
- `violet-{4,5}` + `violet-2` (light-dark hex rgba tint border pairs) → bonobo; for `*-2` in `light-dark()` consider `--bonobo-border-violet` etc.
- `cyan-{2,5}` → bonobo (cyan-2 in light-dark pair)
- `pink-{2,5}` → bonobo (hue drifts slightly — acceptable)
- `green-{5,6,2}` → bonobo
- `red-{2,5,6}` → bonobo

### src/components/memory-graph/MemoryGraphView.module.css

19 hits: `body`, `dark-{5,6,7}`, `default-border`, `text`, `dimmed`. All standard bonobo swaps.

### src/components/viewer/viewer.module.css

12 hits:
- `text` / `dimmed` / `default-border` / `body` / `dark-6` → bonobo equivalents
- Line 96 `var(--mantine-color-default)` → `var(--bonobo-color-body)` (shim maps default = `#1A1B1E` = body)

---

## 5. Wave 2.B Execution Order

Run in this order for maximum visual impact-to-risk ratio:

1. **Fix the attribute-selector bug first** (C-class, 1 line). `TerminalPanel.module.css:6` — `[data-mantine-color-scheme="light"]` → `[data-theme="light"]`. Zero risk, fixes the terminal light-mode theme override.
2. **Fix the spacing collapse** (A′, 3 lines). `AppLayout.module.css:22`, `ChatMessage.module.css:30,43`. Without this, AppLayout padding = 0. High visibility.
3. **Remove dead global selectors** (B-class, 8 sites, 3 files). `RightPanel.module.css:26,30`, `ModelPanel.module.css:958,959,974,975,1030,1031,1032`, `UpdatePanel.module.css:452`. Zero risk when paired with gallery verification; freezes Inference Tuning / right-panel tab styling.
4. **Sweep `--mantine-color-text` / `-dimmed` / `-body` / `-default-border`** across every file. These are the most common refs (hundreds of sites) and 1:1 swaps with no hue drift. High confidence, big reduction in shim surface.
5. **Sweep `--mantine-color-dark-*`** across every file. Identical values, safe.
6. **Sweep `--mantine-color-{blue,red,green,yellow,orange,violet,cyan}-N`** — A-class with identical or near-identical values. Per-file is fine; do not batch across colors because the pink drift deserves a gallery check.
7. **Sweep `--mantine-color-grape-{4,5,9}`** → `--bonobo-color-violet-*`. Removes an alias indirection. `StatusBar.module.css:38`, `BuiltinToolsSection.module.css:89,90`, `ExternalSourceSettings.module.css:101,102`, `CliToolSettings.module.css:82,83`.
8. **Sweep `--mantine-color-pink-*`** — 2 hits in `ModelPanel.module.css:597,598`. Hue drifts — verify in gallery.
9. **Sweep `--mantine-primary-color-filled{,-hover}`** → `--bonobo-color-blue-{6,7}`. 49+ sites. Once done, shrink shim accordingly.
10. **Sweep `--mantine-color-white`** → `#ffffff`. ~20 sites. No bonobo equivalent.
11. **Sweep inline-style TSX refs.** Smaller sites, all `color="var(--mantine-color-dimmed)"` or similar.
12. **Audit `--mantine-color-teal-*` refs decision.** Either (a) accept bonobo's teal-is-really-cyan remapping and sweep — visible color change, or (b) keep the shim. Recommend (b) until Wave 2.A ships a true `--bonobo-color-teal-*` scale matching Mantine's green-teal (blocked on 2.A).
13. **Handle `light-dark()` `-{0,2}` rgba border/background pairs** — `CreateProjectModal.module.css:299,300`, `InfrastructureSettings.module.css:264,265`, `EnvironmentSettings.module.css:264,265`, `McpServerSettings.module.css:278,279`, `CliToolSettings.module.css:267,268`, `ExternalSourceSettings.module.css:385,386`, `ModelPanel.module.css:574,580,586,592,598,604,610,616`. Replace the pair with the matching `--bonobo-border-{error,warning,violet,pink,orange,cyan,teal,success}` + `--bonobo-surface-{error,warning,…}` semantic token where possible. Blocked on 2.A for any color lacking a semantic token.
14. **Migrate `ProjectCodeEditor.tsx:269` dynamic E-class.** Change to `` `var(--bonobo-color-${color}-5)` ``. Whitelist is already bounded by `getFileTypeColor` (blue/yellow/green/orange/violet/teal/gray/cyan/pink/red). Teal shifts hue — acceptable for file-type icon tints.
15. **Shrink `src/index.css` shim.** Once `grep -rn "--mantine-" src/ --exclude=index.css` returns empty for every category except the intentionally retained A′ refs, delete the shim's `:root, .dark { --mantine-* }` block and keep only the body/html base rule, the streamdown overrides, and `color-scheme: dark`.
16. **Update `screenshotService.ts:14`.** Trivial but easy to miss; the property read powers the PNG background color.
17. **Update `FRONTEND.md:357`.** Doc-only F-class — rename `vendor-mantine` chunk entry (stale since `@bonobo/ui@0.7.0`). Cosmetic.

---

## 6. Blocked on Wave 2.A (Library)

Flag these back to the library team — they are NOT Wave 2.B work:

| Item | Reason | Ask for 2.A |
|---|---|---|
| `--mantine-color-teal-*` hue drift | Bonobo teal scale is actually cyan-flavored (`--bonobo-color-teal-2 = #99e9f2`), so swapping would recolor success chips, benchmark "good" bars, status bar dots | Library should either add a true Mantine-green-teal scale under a distinct name (e.g. `--bonobo-color-success-*`) or fix the existing `--bonobo-color-teal-*` values |
| `--mantine-color-{cyan,violet,orange,red,green,yellow,teal,pink,blue}-{0,1}` rgba tints | Bonobo surface tokens exist (`--bonobo-surface-{cyan,warning,error,…}`) but not for every color the app uses as a translucent banner | Ship `--bonobo-tint-{color}-{0,1}` or equivalent; 18 rgba tints currently shimmed here |
| `--mantine-primary-color-light{,-hover}` | rgba tints of primary — no bonobo semantic equivalent | Ship `--bonobo-color-primary-light{,-hover}` |
| Semantic border/surface pairs for `violet/pink/orange/teal/cyan` in light-dark() | 2.A shipped `--bonobo-border-{error,info,success,warning,violet,pink,orange,teal}` — confirm all are available before sweep step 13. Found in tokens.css lines 164–172; `teal` present. `cyan` present via `--bonobo-border-info`. Good. | None — verify only |
| B-class Tabs/Input/Switch/Button/NumberInput styling hooks | After removing `:global(.mantine-*)` rules, some override behavior (focus rings, disabled colors) may regress | If regression found in Wave 1.C gallery, library should expose data-* selector hooks on these primitives so consumers can override without relying on Mantine class leakage |

---

## 7. Notes, Caveats, and Follow-ups

- **`--mantine-color-teal-*` decision.** The compat shim values (`#12b886`, `#20c997`, `#0ca678`) are the Mantine "success" green-teal. Bonobo's `--bonobo-color-teal-*` scale is a cyan-teal (`#22b8cf`, `#17a2b8`). Either we accept the shift (all "teal" UI becomes more cyan), or we keep the shim. This plan recommends keeping the shim until Wave 2.A. Called out per-row as A′ "keep as-is".
- **Pink hue.** Bonobo pink is noticeably more magenta (`#d44fa3`) than Mantine pink (`#e64980`). Visible in `ModelPanel` tuning chips. Gallery check recommended.
- **Spacing sm mismatch.** Mantine `spacing-sm` = 12px; `--space-5` = 12px. The task guidance said `sm → --space-4` (10px). Plan follows task guidance but this is worth re-checking visually on `ChatMessage.module.css:43`.
- **`color-scheme: dark;` pin.** Do NOT remove the `color-scheme: dark;` line from `src/index.css:66`. Several CSS modules use `light-dark()` with the dark branch being the desired rendering; without it, browsers fall back to the light branch and render invisibly.
- **Streamdown overrides.** The `src/index.css` block at lines 37–58 must survive shim shrinkage — it targets the library's own markdown styles and is orthogonal to the `--mantine-*` cleanup.
- **`ColorSchemeContext.tsx` JS inline-setter.** The library's provider sets `--mantine-color-gray-*`, `-body`, `-default-border`, `-default-hover` as inline `style` on `<html>` at runtime. Do not rely on those for styling from CSS modules; they are implementation details that will disappear when Wave 2.A ships. Treat them as "already migrated" here — no refs in the app.
- **No `@mantine/*` JS imports remain.** Confirmed zero via grep. If any reappear, flag loudly — that indicates a regression in the library's export surface.
- **Unusual refs discovered but not in scope.** None. Every `--mantine-*` ref is one of the classified tokens.
