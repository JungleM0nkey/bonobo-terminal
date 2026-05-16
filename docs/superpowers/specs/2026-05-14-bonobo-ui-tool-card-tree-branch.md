# Spec: extend tree-branch design language inside `@bonobo/ui` tool cards

Date: 2026-05-14
Status: Proposed — pre-implementation

## Problem

The bonobo-terminal app uses a tree-branch visual pattern (`├──` / `└──` rows
hanging off a vertical trunk) as a shared design language across:

- Settings KB (`ConfigSection` / `TreeServiceRow`)
- 3D Memory Graph context sidebar (`ContextTreeSidebar`)
- Chat tool-call rounds (newly added: `.toolRound`, `.toolList`, `.toolRow` in
  `src/components/chat/messages/ChatMessage.module.css`)
- `ChainPlanDisplay` (newly added: nested tree of plan entries inside
  `exec_tool_chain` approval cards)

Geometry is centralized in `src/styles/treeBranchVars.css` (`--tree-trunk-x`,
`--tree-branch-stub`, `--tree-row-gutter`, `--tree-branch-anchor-y`,
`--tree-segment-overlap`, `--tree-line-color`).

The pattern currently stops at the **tool-card boundary**. Inside an
`exec_command` card (or `read_file`, `exec_script`, `web_scrape`, etc.) the
body sections — invocation args, stdout, stderr, exit code, attachments — are
rendered by `@bonobo/ui`'s `<ToolCallInline>` with hashed CSS-module class
names (e.g. `_body_unyhi`, `_args_1kjlu`, `_argsCode_3hvvs`, `_expandRow_gp3rc`).
Those names rotate on every library build, so the host cannot reliably target
them with `:global()` selectors.

We want a stable contract so the tree-branch language extends one level deeper
without coupling host CSS to the library's internal hashes.

## Goals

1. Host can paint `├──` / `└──` lines next to each top-level section inside a
   tool card's expanded body, using only `--tree-*` vars.
2. Library remains free to refactor internal markup as long as the contract is
   honored.
3. Zero perf regression — no extra DOM nodes for cards that aren't expanded.
4. Backwards-compatible: existing host code without the new prop renders
   identically to today.

## Non-goals

- Re-styling collapsed (1-line) tool cards. The trunk only applies inside the
  expanded body.
- Animation/transition contract for expand/collapse — out of scope here.
- Per-section type styling (the host owns colors/typography via CSS vars).

## Proposed contract

### Option A — Stable `data-tool-section` attributes (Recommended)

Add `data-tool-section` to each top-level row inside the card body. Stable
section names form a small enum:

| `data-tool-section` | Renders when                                      |
|---------------------|---------------------------------------------------|
| `args`              | Always (the invocation summary)                   |
| `stdout`            | `tool.status === "done"` and stdout present       |
| `stderr`            | stderr present (any status)                       |
| `exit-code`         | `tool.exitCode != null`                           |
| `attachments`       | screenshots / files / videos                      |
| `error`             | `tool.status === "error"`                         |
| `result`            | generic fallback for tools without typed sections |

Library DOM (sketch):

```html
<div class="<hashed>"><!-- card body wrapper -->
  <div data-tool-section="args">…</div>
  <div data-tool-section="stdout">…</div>
  <div data-tool-section="stderr">…</div>
  <div data-tool-section="exit-code">…</div>
</div>
```

Host CSS (sketch — lives in `ChatMessage.module.css`):

```css
:global([data-tool-section]) {
  position: relative;
}

:global([data-tool-section])::before {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: calc(-1 * var(--tree-segment-overlap));
  bottom: calc(-1 * var(--tree-segment-overlap));
  width: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

:global([data-tool-section])::after {
  content: "";
  position: absolute;
  left: calc(-1 * var(--tree-branch-stub));
  top: var(--tree-branch-anchor-y);
  width: var(--tree-branch-stub);
  height: 1px;
  background: var(--tree-line-color);
  pointer-events: none;
}

:global([data-tool-section]:last-of-type)::before {
  bottom: calc(100% - var(--tree-branch-anchor-y));
}
```

The library also adds left padding (`--tree-row-gutter`, default 26px) to the
body wrapper so there's room for the trunk to render. To opt out (or to allow
the host to fully own the trunk), the body wrapper carries
`data-tree-branch="off"` by default, and the host can flip it via a prop.

**Pros**
- Lowest API surface — one attribute per section.
- Host CSS does all painting; no library theme work.
- Library is free to nest divs internally however it likes; only the section
  divs are addressable.

**Cons**
- Host must remember to use the `--tree-*` vars (they're already in `:root`).
- Cross-cutting CSS — if a future host uses the same class on something
  unrelated, the selector would still apply. Mitigated by scoping under a
  parent class.

### Option B — `treeBranch` prop on `<ToolCallInline>`

Pass an explicit `treeBranch?: boolean` prop. When true, the library emits
the `├──` / `└──` pseudo-elements itself using the `--tree-*` vars from
`:root`:

```tsx
<ToolCallInline toolCall={tc} treeBranch />
```

**Pros**
- Self-contained — no host CSS needed.
- Easy to gate (default off, host opts in per usage).

**Cons**
- Library owns the geometry; host can't tweak per-context (e.g. slim anchor
  for single-line rows, like `ChainPlanDisplay` does today via inline
  `style={{ "--tree-branch-anchor-y": "10px" }}`).
- More library churn — every section needs the trunk-segment-overlap +
  branch-stub logic baked in.
- Doesn't help other library components (e.g. `<SourcesBlock>`); each would
  need its own prop.

### Option C — Slot API (rejected)

Expose `<ToolCallInline>` as a compound component with named slots
(`<ToolCallInline.Args>`, `<ToolCallInline.Stdout>`, etc.). Too invasive for
this design problem and breaks the current `toolCall` prop contract.

## Recommendation

**Adopt Option A.** It's the smallest library change, keeps the host in control
of the geometry, and the same selectors will work for `<SourcesBlock>` /
`<ThinkingBlock>` / `<ToolCallGroup>` once they emit `data-tool-section` on
their own internal rows. Option B is reasonable as a follow-up if multiple
hosts adopt the library and we want a default-on tree without per-host CSS.

## Implementation plan

1. **`@bonobo/ui`**: emit `data-tool-section="<enum>"` on each top-level row
   inside `<ToolCallInline>`'s expanded body. Add `--tree-row-gutter` left
   padding to the body wrapper when `data-tree-branch="on"` is set.
2. **`@bonobo/ui`**: extend the same attribute to `<ToolResultRenderer>`,
   `<SourcesBlock>`, and any future composite chat block.
3. **`@bonobo/ui`**: add a `treeBranch?: boolean` prop to `<ToolCallInline>`
   that toggles the `data-tree-branch` attribute (default: `false` to preserve
   current visual).
4. **Library version**: bump patch — additive, no breaking change. Target
   `@bonobo/ui@1.6.2`.
5. **Host**: in `ChatMessage.module.css`, add the `:global([data-tool-section])`
   block under a parent scope (e.g. `.content [data-tree-branch="on"]`) so the
   trunk only paints inside chat messages, not anywhere else `<ToolCallInline>`
   might be used.
6. **Host**: pass `treeBranch` from `ToolCallInline.tsx` wrapper (currently in
   `src/components/chat/blocks/ToolCallInline.tsx`).
7. **Validation**: visual regression screenshot in
   `docs/regression-screenshots/` for an expanded `exec_command` + an expanded
   `read_file` card before/after.

## Open questions

- Does the library's body wrapper currently have `position: relative`?  If
  not, the absolute-positioned pseudo-elements will anchor to the nearest
  positioned ancestor (the card root) and the trunk geometry shifts. The
  library must ensure the body wrapper is the positioning context.
- What's the row-height assumption? `ConfigSection` uses 28px header rows
  (anchor-y 14px). Tool-card sections vary — `args` is typically multi-line
  monospace, `stdout` is multi-line. The branch stub anchors at the FIRST
  line's mid-height; library must ensure `data-tool-section` rows start with
  a fixed-height label (or override `--tree-branch-anchor-y` per row).
- Should pending-approval cards opt out of `treeBranch`? Their parent already
  paints a trunk via the outer `.toolList`. Likely yes — avoid double trunks.

## Cross-references

- `src/styles/treeBranchVars.css` — shared geometry tokens
- `src/components/settings/shared/ConfigSection.module.css` — reference
  implementation of the trunk + per-row branch geometry
- `src/components/chat/messages/ChatMessage.module.css` — `.toolRound`,
  `.toolList`, `.toolRow` (host-side tree-branch shell for chat tool blocks)
- `src/components/memory-graph/ContextTreeRow.module.css` — same pattern in
  the 3D memory graph sidebar
