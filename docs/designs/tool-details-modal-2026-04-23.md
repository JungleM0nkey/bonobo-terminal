# Tool Details Modal — Redesign Spec (2026-04-23)

Issue 1.3 Phase A — UI/UX Polish Pass. Target file: `src/components/settings/ToolSchemaModal.tsx` + `ToolSchemaModal.module.css`.

## Goals & Constraints

- Replace the current flat "description + badge row + schema" dump with a clearly-sectioned details view.
- Keep the brutalist, mono-forward aesthetic already shipped in `ModelPanel.module.css` and `ToolRow.module.css` (9-11px monospace, `border-radius: 0`, uppercase micro-labels with 0.06-0.08em letter-spacing, `light-dark()` tokens).
- Reuse `@bonobo/ui` primitives wherever possible (`Modal`, `Modal.Footer`, `Button`, `Alert`, `TextInput` is not needed). No new design primitives.
- Drop the "Output schema: not yet captured" placeholder entirely.
- Stay `size="lg"` for now; layout must remain readable if the modal size changes later.

## Current vs New

Current (top → bottom, flat):

```
[title]
description paragraph
[category][RISK][avail][triggers][~N tok]   ← one flex-wrap row
[red alert if destructive]
Input schema (h4)
<CodeMirror, unconstrained height>
Output schema: not yet captured — em
[Close]
```

New (sectioned):

```
┌─ Header ──────────────────────────────────────────┐
│  tool_name                         [RISK pill]    │  ← Modal title slot already renders name;
│  description paragraph (dimmed)                    │     risk pill sits top-right of body header
└────────────────────────────────────────────────────┘
┌─ Metadata ────────────────────────────────────────┐
│  CATEGORY      │  code-search                      │
│  AVAILABILITY  │  triggered                        │
│  TRIGGERS      │  find, grep, class, function, ... │
│  EST. COST     │  ~180 tok                         │
└────────────────────────────────────────────────────┘
[ Alert — destructive, conditional ]
┌─ Input schema ────────────────────────────────────┐
│  INPUT SCHEMA                      [Copy] ← top-  │
│  ┌──────────────────────────────────────────────┐ │
│  │  <CodeMirror, max-height: 360px, scroll>     │ │
│  └──────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────┘
Modal.Footer: ............................ [ Close ]
```

## Section-by-section

### Header

The `<Modal>` title slot renders `tool.name` in the library's default heading style — do not duplicate it in the body. The body-level header block is a single `<header className={classes.header}>` containing:

- `<p className={classes.description} id="tool-desc">{tool.description}</p>` — keep `describedBy="tool-desc"` on `<Modal>`.
- `<span className={classes.riskPill} data-risk={tool.riskTier}>` — pinned top-right, floats next to the description paragraph.

Layout: `display: grid; grid-template-columns: 1fr auto; column-gap: 12px; align-items: start;`. Description occupies column 1; risk pill column 2, row 1.

Typography:
- Description: `font-family: var(--font-mono); font-size: 11px; line-height: 1.45; color: var(--bonobo-color-dimmed);` — unchanged size from current `<p>` but explicitly styled.
- Risk pill: `font-family: var(--font-mono); font-size: 9px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; padding: 3px 8px;` — reuse the existing `.risk{Read|Write|Execute|Destructive}` color tokens from `ToolSchemaModal.module.css` via `data-risk` attribute selectors (cleaner than the current string-concat class name).

Spacing: header block `padding-block: 4px 0; margin-bottom: 16px;`.

### Metadata Grid

Replace the flex-wrap badge row with a 2-column key/value grid.

Structure:
```
<dl className={classes.metaGrid}>
  <dt>Category</dt>      <dd>{categoryLabel}</dd>
  <dt>Availability</dt>  <dd>{AVAIL_LABELS[availability]}</dd>
  <dt>Triggers</dt>      <dd>{triggerKeywords.join(", ")}</dd>
  <dt>Est. cost</dt>     <dd>~{estimatedTokens} tok</dd>
</dl>
```

CSS:
- `.metaGrid { display: grid; grid-template-columns: 110px 1fr; row-gap: 6px; column-gap: 12px; margin: 0 0 16px; padding: 12px; border: 1px solid var(--bonobo-color-border); background: light-dark(var(--bonobo-color-dark-0), color-mix(in srgb, white 3%, transparent)); }`
- `.metaGrid dt` — mono 9px, uppercase, `letter-spacing: 0.08em;`, `color: var(--bonobo-color-dimmed);`, `font-weight: 600;`, `align-self: baseline;`. Matches the `.presetGroupLabel` pattern in `ModelPanel.module.css`.
- `.metaGrid dd` — mono 10px, `color: var(--bonobo-color-text);`, `margin: 0;`, `word-break: break-word;` (trigger list can get long).

Conditional rows (hide when empty/default):
- Availability row: hide when `availability === "triggered"` (matches current badge logic).
- Triggers row: hide when `triggerKeywords.length === 0`.
- Est. cost row: hide when `estimatedTokens <= 0`.
- Category row: always shown (Q2 resolution — category stays in the modal).

Do **not** use the colored pill treatment for these values inside the grid — the grid is data, not status. Only the risk pill (status) keeps color.

### Destructive Alert

Unchanged placement and copy. Between Metadata Grid and Schema section.

```tsx
{tool.riskTier === "destructive" && (
  <Alert color="red" variant="light" className={classes.destructiveAlert}>
    Destructive tool — the model may irreversibly modify files or remote state.
  </Alert>
)}
```

Add `margin-bottom: 16px` via `.destructiveAlert`. No icon change needed (Alert ships its own).

### Schema Viewer

Visual block with its own subtle border and a small label bar.

```tsx
<section className={classes.schemaSection}>
  <div className={classes.schemaHeader}>
    <span className={classes.schemaLabel}>Input schema</span>
    <Button
      variant="subtle"
      size="xs"
      onClick={handleCopy}
      aria-label="Copy input schema JSON"
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  </div>
  <div className={classes.schemaBox} ref={schemaRef} tabIndex={0}>
    <CodeMirror ... />
  </div>
</section>
```

CSS:
- `.schemaSection { border: 1px solid var(--bonobo-color-border); margin-bottom: 8px; }`
- `.schemaHeader { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; background: light-dark(var(--bonobo-color-dark-0), var(--bonobo-color-dark-8)); border-bottom: 1px solid var(--bonobo-color-border); }`
- `.schemaLabel { font-family: var(--font-mono); font-size: 9px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--bonobo-color-dimmed); }` — mirrors `.presetGroupLabel`.
- `.schemaBox { max-height: 360px; overflow: auto; }` — CodeMirror handles its own scrollbar internally, but the outer wrap caps visual height and establishes the copy focus target.
- CodeMirror extensions unchanged (`json()`, `EditorView.lineWrapping`, `EditorState.readOnly.of(true)`). Keep `theme={oneDark}` — it harmonizes with the brutalist dark surface.

Delete the `<p><em>Output schema: not yet captured...</em></p>` line entirely.

### Footer / Actions

```tsx
<Modal.Footer>
  <Button variant="subtle" onClick={onClose}>Close</Button>
</Modal.Footer>
```

Copy moves into the schema header, not the footer — it belongs next to the thing it copies. Footer stays right-aligned Close-only, consistent with other settings modals (SpeedTestModal, ProfilesModal).

## Responsive rules

The `<Modal size="lg">` primitive manages its own width. Component must behave at any of these body widths:

- **~400px (sm fallback):**
  - Metadata Grid: collapse `grid-template-columns` to `1fr`. `dt` stacks above `dd` with `row-gap: 2px`; keep the 6px gap between rows. Use `@container (max-width: 440px)` with `container-type: inline-size` on the modal body, or a plain `@media (max-width: 480px)` fallback if container queries aren't viable.
  - Header: risk pill wraps below description (`grid-template-columns: 1fr` + pill gets `justify-self: start; margin-top: 6px;`).
  - Schema box: `max-height: 280px`.
- **600px (default `lg` starts near here):** the spec layout as drawn above.
- **800px+:** no change. Metadata grid keeps its `110px 1fr`; schema viewer grows to fill width; long trigger strings wrap via `word-break: break-word`.

## Keyboard shortcuts

- `Escape` — close (handled by `<Modal>` primitive).
- `Cmd/Ctrl+C` with focus inside `.schemaBox` (or any child) — intercept in a `keydown` listener on `.schemaBox` **only if** `window.getSelection()?.toString()` is empty; otherwise let the browser copy the current selection. When intercepted, copy the full `schemaText` via `navigator.clipboard.writeText`, then set `copied=true` for 1500ms.
- `Tab` order: Close button (in title bar, from Modal primitive) → description link targets (none by default) → Copy button → schema box (`tabIndex={0}`) → footer Close button.

## Accessibility notes

- Modal already applies `role="dialog"` and `aria-modal`. Keep `describedBy="tool-desc"` pointing at the description paragraph.
- Risk pill: add `aria-label={"Risk tier: " + tool.riskTier}` because the visual pill is a badge, not inline prose. Do not rely on color alone — the uppercase text ("DESTRUCTIVE", "EXECUTE", etc.) carries meaning too.
- Metadata Grid uses `<dl>/<dt>/<dd>` so screen readers announce "Category: code-search" pairs.
- Schema box: give the scroll container `tabIndex={0}`, `role="region"`, `aria-label="Input schema JSON"`. This makes it reachable via Tab and announces purpose.
- Copy button: live feedback via `aria-live="polite"` text swap ("Copy" → "Copied"). Screen reader will announce the state change without yanking focus.
- Destructive Alert: `@bonobo/ui` `<Alert color="red">` already uses semantic Mantine alert role — no extra wiring needed.
- Focus on open: Modal primitive focuses the dialog. First interactive element after that is the title-bar Close. This is fine; do not auto-focus the Copy button (would bury the warning for destructive tools).
- Reduced motion: no custom animations in this modal, so the global `@media (prefers-reduced-motion)` rules already in `ModelPanel.module.css` don't need copies here.

## Implementation hints

- **Primitives**: `<Modal>`, `<Modal.Footer>`, `<Button>`, `<Alert>` from `@bonobo/ui`. No `TextInput` needed.
- **CSS Module class names** (rewrite `ToolSchemaModal.module.css`):
  - `.header`, `.description`, `.riskPill` + `[data-risk="destructive"|"execute"|"write"|"read"]` attribute selectors (replaces the four `.risk{Tier}` composed class names).
  - `.metaGrid` (`dl`), styles `dt` / `dd` as descendants.
  - `.destructiveAlert` (margin only).
  - `.schemaSection`, `.schemaHeader`, `.schemaLabel`, `.schemaBox`.
  - Delete: `.badgeRow`, `.categoryBadge`, `.triggerBadge`, `.availBadge`, `.costBadge` (unused after redesign).
- **Keep** existing color mixing tokens from the current file for risk colors — just re-scope them under `[data-risk=...]` selectors.
- **Spacing scale**: 4 / 6 / 8 / 12 / 16 / 24 px. No values outside this scale. Section-to-section vertical rhythm is 16px; intra-section padding is 12px; label-to-value gap is 6-8px; tight flex gaps are 4-6px. Matches `ModelPanel.module.css` usage.
- **Copy handler sketch**:
  ```ts
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number>();
  const handleCopy = async () => {
    await navigator.clipboard.writeText(schemaText);
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
  };
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  ```
- **Keydown listener** scoped to `.schemaBox` ref — don't attach at document level.
- **`AVAIL_LABELS`** constant already exists at module top — reuse it. Move to `const` outside render is already done.

## Out of scope

- Output schema rendering — the source of truth doesn't capture it yet; placeholder removed per spec.
- Tool enable/disable toggle inside the modal — lives in `ToolRow`, not here.
- Syntax highlighting theme swap for light mode — CodeMirror `oneDark` stays. Light-mode polish is a separate task.
- MCP-server-specific metadata (origin server, transport) — surface when/if the data becomes available; not part of this pass.
- Container-query polyfill for the responsive 400px breakpoint — rely on native support (Chrome 105+, Firefox 110+, Safari 16+). Media-query fallback is acceptable if container queries regress.
