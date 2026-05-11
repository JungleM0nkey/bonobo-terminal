# Chat-Panel UX Fixes → `@bonobo/ui` v1.3.0

**Date:** 2026-05-11
**Status:** Approved (design)
**Target release:** `@bonobo/ui@1.3.0` + `bonobo-terminal` version-bump PR

---

## Summary

Seven user-reported chat-panel UX defects, six and a half of which live in the sister `@bonobo/ui` repository at `~/bonobo-ui`. Plan: bundle all fixes into one `@bonobo/ui@1.3.0` release, iterating via the live-source symlink, then unlink → publish → bump `bonobo-terminal` in a single host PR.

## Problem catalogue

| # | User-reported symptom | True location | Root-cause guess |
|---|---|---|---|
| 1 | Mermaid footer buttons (copy / download / open-in-panel) not clickable — cursor stays in drag mode | `~/bonobo-ui/src/components/StreamingMarkdown/useMermaidToolbar.ts` + `StreamingMarkdown.module.css` | Pan/zoom wrapper swallows pointer events; toolbar missing `pointer-events: auto` + z-stacking above the drag surface |
| 2 | Mermaid diagrams look low quality in chat (screenshot: right edge clipped, labels truncated) | `~/bonobo-ui/src/components/StreamingMarkdown/StreamingMarkdown.module.css` (`[data-streamdown="mermaid"]` rules) | SVG laid out at intrinsic width, overflowing the chat column; not a font/DPR issue |
| 3 | Mermaid retry button silently fails — no error, no re-render | `~/bonobo-ui/src/components/DiagramErrorBlock/` + `hooks/useMermaidLoader.ts` | Retry handler doesn't propagate parse errors back to the UI; failure path is swallowed |
| 4 | Approve/Deny tool-call buttons need hover states; "Execute" label and `1/2` counter inside the approval popup don't fit dark palette | `~/bonobo-ui/src/components/ToolCallInline/ToolCallInline.tsx` + `.module.css` (counter rendered from `approvalIndex` / `approvalTotal`); secondary call site in `bonobo-terminal` `src/components/chat/messages/ChatMessage.tsx` (chain "Approve all remaining" branch only) | Default Mantine button colors + no `:hover`/`:focus-visible` rules; counter uses raw token color not surfaced for dark mode |
| 5 | Right-panel diagram view opens zoomed-out, elements not rendering — needs auto-zoom-into-fit on open | `~/bonobo-ui/src/components/SvgPanZoomViewer/SvgPanZoomViewer.tsx` (`fitScale` logic at line 58 already exists) | Initial fit measurement runs before the panel finishes its open animation, so container dimensions are stale; no ResizeObserver-driven refit |
| 6 | Expanded tool-call / exec-command blocks: inner block green left-border duplicates outer; exit-code badge too bright | `~/bonobo-ui/src/components/ToolCallInline/ToolCallInline.module.css` (outer) + `~/bonobo-ui/src/components/ToolResults/CommandResult.tsx` line 83 + companion CSS | Inner block reuses the same accent token at full alpha; exit badge uses saturated `green-5`/`red-5` instead of a muted dark-mode variant |
| 7 | Mermaid drag activates on hover — kidnaps the scroll wheel when scrolling through the chat | same as item 1 — `useMermaidToolbar.ts` + `StreamingMarkdown.module.css` | `cursor: grab` and event-binding are unconditional on the mermaid container |

## Approved choices (from brainstorming Q&A)

- **Release cadence:** single `@bonobo/ui@1.3.0` containing all seven fixes — one atomic review, one host bump PR. *(Recommended option chosen.)*
- **Item 2 cause:** sizing/clipping, **not** font/SVG sharpness. Fix targets layout/width, not DPR rendering. *(Recommended.)*
- **Item 5 approach:** ResizeObserver on the panel container; refit on settle. Also covers future panel-resize regressions. *(Recommended.)*
- **Dev workflow:** live-source symlink for iteration, unlink + `bun install` before any production build, per CLAUDE.md. *(Recommended.)*

## Architecture

Two repositories, one coordinated change:

```
~/bonobo-ui                       (sister repo, source of fixes 1-7)
  ├── src/components/
  │     ├── StreamingMarkdown/    ← items 1, 2, 3, 7
  │     │     ├── useMermaidToolbar.ts          (drag-engagement + pointer-events)
  │     │     ├── StreamingMarkdown.module.css  (sizing, cursor, toolbar layer)
  │     │     ├── hooks/useMermaidLoader.ts     (retry error propagation)
  │     │     └── ../DiagramErrorBlock/         (visible error surface)
  │     ├── SvgPanZoomViewer/     ← item 5
  │     │     └── SvgPanZoomViewer.tsx           (ResizeObserver-driven refit)
  │     ├── ToolCallInline/       ← items 4, 6 (outer border + counter + approve/deny)
  │     │     ├── ToolCallInline.tsx
  │     │     └── ToolCallInline.module.css
  │     └── ToolResults/          ← item 6 (exit badge)
  │           └── CommandResult.tsx
  └── package.json                ← bump to 1.3.0

~/bonobo-terminal                 (host repo)
  ├── src/package.json            ← @bonobo/ui pin → ^1.3.0
  └── (no source changes expected; host only consumes via wrapper components)
```

Live-source workflow:

```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui   # link for HMR
# … iterate, verify in `bun run dev` …
rm ~/bonobo-terminal/src/node_modules/@bonobo/ui                    # unlink
cd ~/bonobo-terminal/src && bun install                              # restore from Verdaccio
```

## Phase plan

### Phase 1 — Mermaid chat block (items 7, 1, 2, 3)

Sequenced inside the phase so each fix builds on a known-good base.

**1.1 (item 7) — Click-to-engage drag**
- `useMermaidToolbar.ts`: stop applying `cursor: grab` and pan handlers on hover; require explicit click (`pointerdown` on the diagram body, not the toolbar) to enter "engaged" mode. Add `data-drag-engaged` attribute on the mermaid element.
- `StreamingMarkdown.module.css`: split selectors — `[data-streamdown="mermaid"]:not([data-drag-engaged])` → `cursor: default; pointer-events on toolbar`. Engaged state → `cursor: grab` / `grabbing`.
- Disengage on `pointerleave`, `Esc`, or click outside the mermaid box.
- **Accept:** scrolling the mouse wheel while hovering a non-engaged diagram scrolls the chat; click toggles engaged + grab cursor + pan works.

**1.2 (item 1) — Footer buttons clickable**
- `useMermaidToolbar.ts`: ensure toolbar is appended *outside* (or visually above) the pan/zoom surface, and explicitly set `pointer-events: auto` plus a `z-index` above the diagram.
- Toolbar buttons get `e.stopPropagation()` on `pointerdown` so they never start a drag.
- **Accept:** all three buttons fire their click handlers regardless of drag-engaged state; copy / download / open-in-panel each tested independently.

**1.3 (item 2) — Sizing/clipping**
- `StreamingMarkdown.module.css` `[data-streamdown="mermaid"] svg` (line 465) → enforce `max-width: 100%`, `width: 100%`, `height: auto`, and `display: block`. Container gets `overflow: visible` (current rule may be clipping) plus `min-width: 0` so flex/grid parents allow shrink.
- Verify with the screenshot's "BIGBOX 192.168.100.200" diagram and the existing Ladle stories.
- **Accept:** wide node labels are no longer truncated at the right edge of the chat column; top label is not cropped.

**1.4 (item 3) — Retry surfaces errors**
- `useMermaidLoader.ts`: catch parse errors from `mermaid.render()`, surface them through a state hook → `DiagramErrorBlock` displays the error message + actionable hint (e.g. "Diagram syntax invalid: …").
- `DiagramErrorBlock`: retry button calls back into the loader, awaits, and on a second failure leaves the error block populated with the *latest* error text (no silent no-op).
- Add a console.warn on each failure for observability.
- **Accept:** intentionally-broken diagram (e.g. `graph TD A--B` malformed) shows the parser error; retry on a still-broken diagram updates the error text; retry on a now-valid diagram renders the diagram.

### Phase 2 — Diagram side panel auto-fit (item 5)

- `SvgPanZoomViewer.tsx`: replace the single mount-time `fitScale` calculation with a `ResizeObserver` on the panel container ref. On each settled measurement (debounced via `requestAnimationFrame`), recompute `fitScale = min(cw / svgW, ch / svgH) * 0.95` (raised from 0.9 — small headroom but more screen utilization).
- Trigger an initial fit on the first observation that returns non-zero dimensions (i.e. after the open animation reveals real width/height).
- Preserve user zoom: only auto-fit when the viewer is in "untouched" state (track a `userHasInteracted` flag; reset on diagram change).
- **Accept:** opening the diagram tab from the chat shows the diagram centered at fit-scale. Resizing the right panel divider refits. After the user wheel-zooms once, panel resizes no longer override their scale.

### Phase 3 — Tool-call polish (items 6, 4)

**3.1 (item 6) — Nested green line + exit badge**
- `ToolCallInline.module.css`: scope the existing left border to top-level only. Nested `.toolCallRoot .toolCallRoot` (or equivalent selector for inner blocks rendered inside `ToolResultRenderer`) → border-width `1px` (was likely 2–3px) at `opacity: 0.4` or via `color-mix(... transparent 60%)` against the existing accent token.
- `ToolResults/CommandResult.tsx` line ~83 (`exit {exitCode}`): swap from saturated `green-5`/`red-5` to muted `teal-9`/`red-9` (deep dark-mode tokens), reduce font-size by one step, lower the badge background alpha.
- **Accept:** screenshot 115842 reshot: inner block border is visibly thinner + faded; exit badges read as accents not alerts.

**3.2 (item 4) — Approve/Deny hover + counter**
- `ToolCallInline.tsx` / `.module.css` (approval card area): add `:hover` (background tint + slight elevation), `:focus-visible` (ring using `--bonobo-color-accent`), and `:active` (translateY 1px or pressed bg) states for both buttons.
- "Execute" label + `1/2` counter restyled using `--bonobo-text-secondary` + smaller font; counter pill background switches from default to `--bonobo-surface-active`.
- Mirror the same hover treatment on the chain "Approve all remaining" branch in `bonobo-terminal/src/components/chat/messages/ChatMessage.tsx` (already uses `<Button>`; just confirm it inherits the same updated styles or adjust if needed).
- **Accept:** tabbing through the approval card shows visible focus rings; mouse hover gives clear feedback; counter reads as part of the dark theme rather than a bright accent.

### Phase 4 — Release & host integration

1. `~/bonobo-ui`: bump `package.json` → `1.3.0`. Update CHANGELOG with the seven fix entries.
2. Run the full Ladle visual story pass on the touched components (StreamingMarkdown, SvgPanZoomViewer, ToolCallInline, CommandResult, DiagramErrorBlock).
3. Run `bun test` and `bun run typecheck` in `~/bonobo-ui`.
4. Publish to Verdaccio: `npm publish --registry http://192.168.100.133:4873/`.
5. In `~/bonobo-terminal`: `rm src/node_modules/@bonobo/ui` (unlink), `cd src && bun install` (pulls 1.3.0 from Verdaccio), confirm `src/package.json` floor is `^1.3.0` (bump if needed).
6. `bun run dev` smoke test: render a chat with a mermaid diagram, open it in the side panel, fire a tool-call approval flow, expand an `exec_command` result. Capture before/after screenshots for the PR.
7. Commit + push on `bonobo-terminal main` with a single bundled change.

## Acceptance criteria (consolidated)

For each of the seven items, the corresponding "Accept" bullet in its phase above is the gate. The release is shippable when:

- All seven Accept bullets verified in the dev server.
- Ladle stories in `~/bonobo-ui` pass without visual regression.
- `bun run typecheck` clean in both repos.
- `bun run build` succeeds in `~/bonobo-terminal/src` *after* the symlink is removed.
- Console is clean across the smoke flow (no new warnings or errors).

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Forgetting to unlink before `vite build` → host build breaks | Phase 4 step 5 is explicit + the spec lists it as a gate. Optionally add a pre-build check in package.json scripts to refuse a symlinked dep. |
| Mermaid CSS width change regresses other diagram types (sequence, gantt, etc.) | Ladle pass in Phase 4 step 2 includes all mermaid stories; run before publish. |
| ResizeObserver refit fires during animation and causes jitter | Debounce via `requestAnimationFrame` + skip if `userHasInteracted` is true (Phase 2). |
| Theme token drift (`--mantine-*` removed in 1.0.0) | Grep the touched files for `--mantine-` before publish; replace with `--bonobo-` equivalents. |
| Approval-card style changes break the chain "Approve all remaining" branch in host | Phase 3.2 explicitly checks the host call site after the lib change lands. |

## Out of scope

- Generic mermaid theming (we only fix the sizing/clipping, not custom palette).
- DPR-aware SVG sharpening (per Q2 answer — user confirmed sizing not blur).
- Refactoring `useMermaidToolbar` from imperative DOM injection to declarative React (large change, not requested).
- Any change to the `bonobo-terminal` `ChatPanel` / `ChatMessage` approval flow logic — purely styling consistency check.

## Handoff

After this spec is approved by the user, hand off to the `superpowers:writing-plans` skill to produce a step-by-step implementation plan covering both repos.
