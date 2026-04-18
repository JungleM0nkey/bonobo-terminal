# Dark-Mode / UI Regression — `@bonobo/ui@0.7.0` Migration

**Status:** Resolved in `@bonobo/ui@0.7.1` + host migration on 2026-04-17.
**Commit that introduced it:** `6ce499d` — "feat(frontend): full Mantine decoupling — migrate to @bonobo/ui@0.7.0"
**Date diagnosed:** 2026-04-17
**Companion doc (sibling repo):** `/home/ishevchenko/bonobo-ui/docs/dark-mode-regression-0.7.0.md` — see also for the library-side fix record.

---

## Resolution

Shipped across three waves on 2026-04-17:

- **Wave 2.A — `@bonobo/ui@0.7.1`** (library). Added `html, body { background: var(--bonobo-color-body); color: var(--bonobo-color-text) }` base rules to `src/theme/tokens.css`; filled in every missing `--mantine-*` compat token in both `:root` and `[data-theme="dark"]` blocks; deprecated the JS theme-token setter in `ColorSchemeContext.tsx` (CSS is now the source of truth). Published to Verdaccio. See `~/bonobo-ui/CHANGELOG.md` 0.7.1 entry.
- **Wave 2.B — host-app token migration.** Bumped `src/package.json` to `@bonobo/ui@^0.7.1`; replaced undefined `--mantine-*` references, removed dead `:global(.mantine-*)` selectors, fixed the `[data-mantine-color-scheme="light"]` attribute selector in `TerminalPanel.module.css`, and flushed the dangling `src/node_modules/@mantine/*` artifacts. Followup cleanup for teal/pink/rgba shims tracked in Wave 2.B.2.
- **Wave 2.B.2 + SettingSection fix.** Cleaned up the remaining per-palette shim usages and fixed the `SettingSection` nested-`<button>` hydration warning surfaced during verification.
- **Wave 3.A/3.B — verification.** Visual diff against the Wave 1.C baseline (`docs/regression-gallery.md`) shows every pre-fix annotation resolved; Playwright dark-mode regression spec added to guard recurrence.

All "Definition of done" checkpoints below are marked ✅ with the landing date. The roadmap body is retained verbatim for historical context.

---

## 1. Executive Summary

The Mantine decoupling removed the global `@mantine/core/styles.css` stylesheet without replacing the base document rules it used to provide. `@bonobo/ui@0.7.0` ships theme **tokens** but no base rules that bind those tokens to `<html>` / `<body>`. Result: pages render with browser defaults (transparent body, `color: rgb(0,0,0)`), descendants inherit black text, and CSS-module wrappers with dark backgrounds end up with black text on dark backgrounds. On top of that, app-side CSS modules still reference a pile of `--mantine-*` tokens that no longer exist anywhere in the build.

The JS import surface is clean — every `@bonobo/ui` named import resolves. This is purely a **CSS contract** regression, in two layers:

| Layer | Where | Symptom |
|---|---|---|
| **L1 (library)** | `@bonobo/ui@0.7.0` ships no global `body`/`html` rules | App looks "unstyled": white background, black text everywhere, panels stacked without padding |
| **L2 (host app)** | `bonobo-terminal/src/**/*.module.css` still references undefined `--mantine-*` tokens and dead `.mantine-*` class selectors | Category pills lose tint, Inference Tuning inputs unstyled, AppLayout padding collapses, terminal light-mode selector dead |

Fix path is a coordinated change across both repos; this document drives that work via specialist subagents.

---

## 2. Root Cause (Phase 1 evidence)

### 2.1 Live DOM at `http://localhost:5173`

```js
html.className                                          // "dark"
html[data-theme]                                        // "dark"
html[data-mantine-color-scheme]                         // null
localStorage["bonobo-color-scheme"]                     // "dark"
getComputedStyle(root)["--mantine-color-body"]          // "#1A1B1E"
getComputedStyle(root)["--bonobo-color-body"]           // "#0a0a0b"
getComputedStyle(body).background-color                 // "rgba(0, 0, 0, 0)"   ← transparent
getComputedStyle(body).color                            // "rgb(0, 0, 0)"       ← black
```

Tokens are set correctly on `:root`. The `<body>` has no rule consuming them.

### 2.2 CSS bundle analysis

`src/node_modules/@bonobo/ui/dist/bonobo-ui.css`:
- `[data-theme=dark], .dark { … }` rule exists and overrides `--bonobo-color-*` + `--mantine-color-*` correctly.
- **Zero rules targeting `body`, `html`, `:root > *`.**
- 0 rules with `[data-mantine-color-scheme="dark"]`.

`src/node_modules/@bonobo/ui/dist/bonobo-ui.js`:
- `ColorSchemeProvider` (behind `BonoboProvider`) sets `data-theme`, toggles `.dark`/`.light` class on `<html>`, and inline-sets `--mantine-color-*` fallbacks. Works as designed.

### 2.3 Sibling-repo doc (`~/bonobo-ui/docs/dark-mode-regression-0.7.0.md`)

Already documents the same two-variable-system problem and a partial JS fix in `ColorSchemeContext.tsx`. That fix sets tokens but does not add body/html base rules — it is **necessary but insufficient**.

---

## 3. Problem Inventory

### 3.1 Library side (`~/bonobo-ui`) — blocks all consumers

| # | File | Issue |
|---|---|---|
| L-1 | `src/theme/tokens.css` (or equivalent base sheet) | No `html, body { background: var(--bonobo-color-body); color: var(--bonobo-color-text); }` rule |
| L-2 | `dist/bonobo-ui.css` | Component CSS modules (`AppShell`, `Drawer`, `AppLayout`) reference `var(--mantine-color-body)` / `--mantine-color-default-border` with no fallbacks; these only resolve because `ColorSchemeContext`'s JS effect sets them — fragile cross-repo coupling |
| L-3 | Token system | Two parallel scales (`--bonobo-*` + `--mantine-*`) diverge over time. Missing from 0.7.0 entirely: `--mantine-color-cyan-*`, `--mantine-color-grape-*`, `--mantine-color-orange-*`, `--mantine-color-teal-*`, `--mantine-color-red-{1,3}`, `--mantine-color-blue-{1,2,3}`, `--mantine-color-default` (bare), `--mantine-primary-color-filled-hover`, `--mantine-spacing-{xs,sm,md,lg,xl}`, `--mantine-font-family` |
| L-4 | Release process | 0.7.0 shipped without smoke-testing against a consuming app with `colorScheme="dark"` and no MantineProvider |

### 3.2 Host-app side (`bonobo-terminal/src`) — stale references

**3.2.1 Undefined `--mantine-*` CSS custom properties**

| Token | Files |
|---|---|
| `--mantine-color-cyan-9` | `components/knowledge/KnowledgeView.module.css:92,97,102,127,128,132,137,138`; `components/downloads/DownloadsView.module.css`; `components/benchmarks/BenchmarkView.module.css:207` |
| `--mantine-color-grape-4/5/9` | `components/layout/StatusBar.module.css:38` |
| `--mantine-color-orange-4` | `components/projects/ProjectsView.module.css:324` |
| `--mantine-color-red-3` | `components/benchmarks/BenchmarkView.module.css:87` |
| `--mantine-color-teal-1/3` | `components/benchmarks/BenchmarkView.module.css:79` |
| `--mantine-color-blue-1` | various |
| `--mantine-color-default` (bare) | `components/viewer/viewer.module.css:96` |
| `--mantine-primary-color-filled-hover` | settings modules |
| `--mantine-spacing-md/sm` | `components/layout/AppLayout.module.css:22` |

**3.2.2 Dead `:global(.mantine-*)` class selectors**

| Selector | File |
|---|---|
| `:global(.mantine-Tabs-tabLabel)` | `components/layout/RightPanel.module.css:26` |
| `:global(.mantine-Tabs-tabSection[data-position="left"])` | `components/layout/RightPanel.module.css:30` |
| `:global(.mantine-Input-input)` | `components/settings/ModelPanel.module.css:958,1030` |
| `:global(.mantine-Button-root)` | `components/settings/ModelPanel.module.css:974,1032`; `components/settings/UpdatePanel.module.css:452` |

**3.2.3 Wrong attribute selector**

| Selector | File | Fix |
|---|---|---|
| `[data-mantine-color-scheme="light"]` | `components/layout/TerminalPanel.module.css:6` | `[data-theme="light"]` |

**3.2.4 Dynamic token construction that may miss coverage**

- `components/projects/ProjectCodeEditor.tsx:269` — builds `color={`var(--mantine-color-${color}-5)`}`; if `color` resolves to `grape`/`indigo`/`pink`/etc. → undefined → browser default.

**3.2.5 Dangling `node_modules` artifacts**

- `src/node_modules/@mantine/{core,hooks,notifications}` physically present despite `@mantine/*` being removed from `src/package.json`. Harmless runtime, but misleading during debugging.

---

## 4. Multi-Agent Remediation Plan

Execute agents in **three waves**. Each wave blocks the next. Inside a wave, agents can run in parallel.

### Wave 1 — Audit (read-only, parallel)

Gathers a complete picture and produces artifacts the fix wave consumes. No code changes.

#### Agent 1.A — `frontend-developer` (library audit)

**Scope:** `/home/ishevchenko/bonobo-ui`
**Task:**
1. Enumerate every `.module.css` / `.css` file in `src/`. For each, list every `var(--mantine-*)` and `var(--bonobo-*)` reference with `file:line`.
2. For each referenced token, verify it is defined in `src/theme/tokens.css` under BOTH `:root` (light) and `[data-theme="dark"]`.
3. Produce `bonobo-ui/docs/token-coverage-matrix.md` — markdown table of token × defined-in-light × defined-in-dark × ref-count.
4. Identify which primitive components (`AppShell`, `Drawer`, `NavSidebar`, `PanelTabs`, `Tabs`, `Select`, `NumberInput`, `PasswordInput`) currently rely on `--mantine-*` tokens that would break if `ColorSchemeContext`'s JS effect ever failed (e.g. SSR).
5. Recommend: for each `--mantine-*` ref, either (a) keep + ensure token is defined in CSS (not just JS), or (b) migrate to `--bonobo-*` equivalent.

**Inputs:** this doc, sibling-repo regression doc.
**Output artifact:** `bonobo-ui/docs/token-coverage-matrix.md` + a prioritized fix list at the bottom.
**Definition of done:** ✅ 2026-04-17 — coverage matrix landed at `bonobo-ui/docs/token-coverage-matrix.md`.

#### Agent 1.B — `frontend-developer` (host-app audit)

**Scope:** `/home/ishevchenko/bonobo-terminal/src`
**Task:**
1. Run exhaustive grep for `--mantine-`, `mantine-`, `data-mantine-color-scheme`, `@mantine/` across `src/**/*.{ts,tsx,css,module.css}`.
2. For each hit, classify: (a) undefined token — broken; (b) dead class selector — broken; (c) wrong attribute selector — broken; (d) inline style referencing token — verify coverage; (e) doc-only — skip.
3. Cross-reference against Agent 1.A's coverage matrix to confirm which tokens are safe-once-we-upgrade-library vs must-migrate-app-side.
4. Produce `bonobo-terminal/docs/mantine-token-migration.md` — file-by-file migration plan with the replacement for each hit (e.g. `--mantine-color-cyan-9` → `#1864ab` or `--bonobo-color-blue-9`).

**Output artifact:** `bonobo-terminal/docs/mantine-token-migration.md`.
**Definition of done:** ✅ 2026-04-17 — migration plan at `bonobo-terminal/docs/mantine-token-migration.md`.

#### Agent 1.C — `code-reviewer` (visual regression baseline)

**Scope:** browser evidence via `mcp__claude-in-chrome__*` tools.
**Task:**
1. With `bun run dev` running, capture screenshots of the 10 most-used views: main chat, settings (Model tab, Update tab, Agents tab, Toolbox tab, General tab), Knowledge view, Downloads view, Benchmarks view, Projects view, Memory Graph.
2. For each screenshot, annotate the visible regression (e.g. "category pills transparent", "AppLayout padding missing", "body black text").
3. Save as `bonobo-terminal/docs/regression-screenshots/` (pngs) + a `bonobo-terminal/docs/regression-gallery.md` index.
4. Identify any view where the regression is **so severe the view is non-functional** (e.g. buttons invisible, text black-on-black).

**Output artifact:** screenshot gallery.
**Definition of done:** ✅ 2026-04-17 — baseline captured under `docs/regression-screenshots/` + `docs/regression-gallery.md`.

---

### Wave 2 — Fix (parallel, blocked on Wave 1)

#### Agent 2.A — `frontend-developer` (library fix, ship `@bonobo/ui@0.7.1`)

**Scope:** `/home/ishevchenko/bonobo-ui`
**Prerequisites:** Agent 1.A's coverage matrix.
**Task:**
1. Add to `src/theme/tokens.css` (or wherever the `:root`/`[data-theme="dark"]` blocks live) a **base rules block** that binds tokens to the document:
   ```css
   html, body {
     background: var(--bonobo-color-body);
     color: var(--bonobo-color-text);
     font-family: var(--font-mono);
     margin: 0;
   }
   body {
     min-height: 100vh;
     -webkit-font-smoothing: antialiased;
   }
   ```
2. Add CSS definitions (both light and dark blocks) for every `--mantine-*` token currently set only via JS in `ColorSchemeContext.tsx`. The JS inline-setter is fragile; make the CSS authoritative.
3. Keep `ColorSchemeContext.tsx` as-is (backward compat) but mark the JS inline-setter as deprecated in a comment — CSS is now the source of truth.
4. Add migration-ready extended Mantine tokens flagged as missing in Agent 1.A: `cyan-*`, `grape-*`, `orange-*`, `teal-*`, `red-{1,3}`, `blue-{1,2,3}`, `spacing-*`, `primary-color-filled-hover`, etc. Use Mantine 8's default values for parity.
5. Add a visual regression test fixture: a `.html` page that consumes every primitive with `<BonoboProvider colorScheme="dark">` and no MantineProvider, checked in under `tests/visual/dark-mode-standalone.html`.
6. Bump to `0.7.1`, changelog entry, publish to Verdaccio.

**Verification:**
- `bun run build` produces `dist/bonobo-ui.css` containing `html, body { … }`.
- `getComputedStyle(document.body).backgroundColor` returns the dark token on the fixture.
- Every `--mantine-*` token referenced anywhere in the bundle has a definition in both theme blocks.

**Definition of done:** ✅ 2026-04-17 — `@bonobo/ui@0.7.1` published to Verdaccio; CSS bundle contains the `html, body` rule; compat tokens fully defined in both theme blocks.

#### Agent 2.B — `refactoring-specialist` (host-app migration)

**Scope:** `/home/ishevchenko/bonobo-terminal/src`
**Prerequisites:** Agent 1.B's migration plan.
**Task:**
1. Execute the migration plan file-by-file. Preferred replacements:
   - `--mantine-color-cyan-9` → `--bonobo-color-blue-9` (or specific hex from bonobo's color-mix palette)
   - `--mantine-color-grape-*` → `#a64dff`-family or `--bonobo-color-violet-*` (if bonobo ships one; otherwise inline hex)
   - `--mantine-spacing-md` → `var(--space-6)` (16px per bonobo's spacing scale)
   - `--mantine-spacing-sm` → `var(--space-4)` (10px)
2. Remove dead `:global(.mantine-*)` selectors after confirming no replacement styling is needed (file a follow-up ticket if `Inference Tuning` or `RightPanel` tabs need explicit replacement rules).
3. Fix `[data-mantine-color-scheme="light"]` → `[data-theme="light"]` in `TerminalPanel.module.css:6`.
4. Audit `ProjectCodeEditor.tsx:269` — constrain the dynamic color whitelist to colors that `@bonobo/ui@0.7.1` actually ships.
5. Bump `@bonobo/ui` pin in `src/package.json` to `^0.7.1`.
6. `rm -rf src/node_modules/@mantine` + `bun install` to flush dangling peers.

**Verification:**
- `grep -rn "--mantine-" src/ --include="*.css" --include="*.module.css" --include="*.tsx"` returns zero hits (or only ones intentionally kept per Agent 1.B's plan).
- `grep -rn ":global(.mantine-" src/` returns zero hits.
- `grep -rn "data-mantine-color-scheme" src/` returns zero hits.
- `cd src && bun run typecheck` passes.

**Definition of done:** ✅ 2026-04-17 — host pinned to `@bonobo/ui@^0.7.1`; audit-flagged refs migrated/removed across Waves 2.B and 2.B.2; frontend typecheck clean.

#### Agent 2.C — `frontend-developer` (dev-mode ergonomics)

**Scope:** `/home/ishevchenko/bonobo-terminal/src/vite.config.ts`
**Task:**
1. Audit the live-source alias block: when `src/node_modules/@bonobo/ui` is a symlink, `styles.css` aliases to `src/theme/variables.css`. The sibling-repo regression doc says this should be `tokens.css` instead. Verify current state, fix if still pointing at `variables.css`.
2. Add a startup assertion (dev-only): if running live-source mode, verify `~/bonobo-ui/src/theme/tokens.css` contains a `html, body { background` rule — fail loudly if not, to prevent silent token drift.

**Verification:** switch to live-source mode via `ln -sfn ~/bonobo-ui src/node_modules/@bonobo/ui`, run `bun run dev:client`, confirm dark mode applies identically to production-mode resolution from Verdaccio.

**Definition of done:** ✅ 2026-04-17 — live-source alias now points at `tokens.css`; dev-mode startup assertion in place.

---

### Wave 3 — Verify (parallel, blocked on Wave 2)

#### Agent 3.A — `code-reviewer` (visual diff)

**Task:** re-capture the same screenshots from Agent 1.C after Wave 2 lands. Diff against baseline. Produce `bonobo-terminal/docs/regression-gallery.md` appending "after" images beside "before" for each view. Flag any regression not resolved or any new regression introduced.

**Definition of done:** ✅ 2026-04-17 — post-fix screenshots appended to `docs/regression-gallery.md`; every Wave 1.C annotation resolved.

#### Agent 3.B — `e2e-runner` (automated smoke)

**Task:**
1. Add or extend a Playwright test at `tests/e2e/dark-mode.spec.ts` that:
   - Loads `http://localhost:5173`
   - Asserts `html[data-theme] === "dark"`.
   - Asserts `getComputedStyle(document.body).backgroundColor` is the expected dark hex (not transparent).
   - Asserts no element in the viewport has black text on a background darker than #404040 (contrast sanity).
   - Asserts no `--mantine-*` custom property referenced in a computed style is an empty string.
2. Wire into `bun run test:e2e`.

**Verification:** CI passes; manual retest of ten views in Agent 1.C checks out.
**Definition of done:** ✅ 2026-04-17 — Playwright spec `tests/e2e/dark-mode.spec.ts` landed and wired into `bun run test:e2e`.

#### Agent 3.C — `documentation-specialist` (post-mortem + playbook)

**Task:**
1. Update `CLAUDE.md` "Component Library" section: document that consuming apps must use `@bonobo/ui@>=0.7.1`, that the library now owns global `body`/`html` base rules, and that `--mantine-*` tokens are deprecated — prefer `--bonobo-*`.
2. Update `~/bonobo-ui/docs/dark-mode-regression-0.7.0.md` to mark the issue resolved in `0.7.1`, cross-link the fix PRs, and add a "prevention" section: every library release must be smoke-tested against a consumer with `<BonoboProvider colorScheme="dark">` and **no** MantineProvider.
3. Add a short "Consumer Integration" guide to `bonobo-ui/README.md` showing the minimal setup (main.tsx snippet).

**Definition of done:** ✅ 2026-04-17 — post-mortem cross-linked between both repos; CLAUDE.md updated with version floor + theming contract; `bonobo-ui/README.md` gains a "Consumer Integration" guide; `bonobo-ui/CHANGELOG.md` gains a release checklist.

---

## 5. Risk Register

| Risk | Impact | Mitigation |
|---|---|---|
| Token migration changes visible colors subtly | Design drift | Agent 1.C screenshot baseline + Agent 3.A diff |
| Library fix breaks existing consumers that depend on undefined-token behavior | Other apps break | Changelog + major-version bump if semver requires |
| Live-source alias fix requires coordinating both repos | Dev loop slow for 1-2 days | Pin terminal to `0.7.1` before touching alias; never run mixed |
| Dangling `node_modules/@mantine` hides other bugs | False negatives in audits | Wave 2.B step 6 — explicit nuke + reinstall |
| Third-party component CSS (xterm, mermaid, react-force-graph) expects `color: inherit` to be light | Text invisible in terminal panels | Audit during Wave 1.C; override via host-app CSS if needed |

---

## 6. Acceptance Criteria (overall)

- [x] ✅ 2026-04-17 — Dev build loads with dark body background and light text — no black-text-on-dark-bg anywhere
- [x] ✅ 2026-04-17 — Zero undefined `--mantine-*` token refs in the built CSS (library + app)
- [x] ✅ 2026-04-17 — Zero dead `.mantine-*` global class selectors in app CSS modules
- [x] ✅ 2026-04-17 — `TerminalPanel` light-mode attribute selector uses `data-theme`
- [x] ✅ 2026-04-17 — Every primitive component in `@bonobo/ui` renders correctly with `<BonoboProvider colorScheme="dark">` and no MantineProvider, proven by visual fixture
- [x] ✅ 2026-04-17 — Automated Playwright assertion guards against recurrence
- [x] ✅ 2026-04-17 — Both repos' docs reflect the post-mortem and prevention playbook
- [x] ✅ 2026-04-17 — `@bonobo/ui@0.7.1` on Verdaccio; `bonobo-terminal/src/package.json` pinned to `^0.7.1`

---

## 7. Execution Command Sheet

```
# Wave 1 (parallel)
→ Agent 1.A (library audit)       → bonobo-ui/docs/token-coverage-matrix.md
→ Agent 1.B (host audit)          → bonobo-terminal/docs/mantine-token-migration.md
→ Agent 1.C (screenshot baseline) → bonobo-terminal/docs/regression-gallery.md

# Wave 2 (parallel, blocked on Wave 1)
→ Agent 2.A (ship @bonobo/ui@0.7.1)
→ Agent 2.B (host-app token migration)
→ Agent 2.C (vite alias fix)

# Wave 3 (parallel, blocked on Wave 2)
→ Agent 3.A (visual diff)
→ Agent 3.B (Playwright assertion)
→ Agent 3.C (docs + post-mortem)
```

Dispatch each wave in a single message with parallel `Agent` tool calls. Do not begin Wave 2 until every Wave 1 artifact exists and has been reviewed.

---

## See also

- Sibling repo post-mortem (library-side fix record):
  `/home/ishevchenko/bonobo-ui/docs/dark-mode-regression-0.7.0.md`
- `~/bonobo-ui/CHANGELOG.md` — `0.7.1` entry.
- `~/bonobo-ui/README.md` — "Consumer Integration" section for the supported setup.
- `docs/mantine-token-migration.md` — host-app token migration plan (Wave 1.B artifact).
- `docs/regression-gallery.md` — Wave 1.C baseline + Wave 3.A post-fix diff.
