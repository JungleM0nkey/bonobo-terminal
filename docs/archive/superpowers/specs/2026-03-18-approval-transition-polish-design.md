# Approval Transition Polish — Design Spec

**Date:** 2026-03-18
**Status:** Approved

## Problem

When the LLM emits multiple tool calls requiring user approval, consecutive approval prompts appear and disappear instantly with no visual transition. The user experience is jarring — it's hard to tell whether a new prompt appeared or the same one flickered. There is no entry animation, no exit animation, and no sequence indicator.

### Root Cause

1. Each pending `ToolCallInline` uses `key={toolCall.id}` (unique UUID), so React fully unmounts/remounts between approvals — no DOM reuse.
2. `removePendingApproval()` fires synchronously on button click, removing the component from DOM in the same frame.
3. No CSS `animation` or `transition` on `.root[data-status="pending"]` — the yellow block snaps in instantly.
4. No sequence indicator ("2 of 3") to distinguish consecutive prompts.

## Solution

**Option B: CSS Entry Animation + Sequence Counter**

Two changes that together provide clear visual distinction between consecutive approval prompts:

### 1. CSS Entry Animation

Add a `@keyframes approvalSlideIn` to `ToolCallInline.module.css`:

```css
@keyframes approvalSlideIn {
  from {
    opacity: 0;
    transform: translateX(-8px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

.root[data-status="pending"] {
  /* existing border + background styles unchanged */
  animation: approvalSlideIn 200ms ease-out;
}
```

Since React remounts the component (new `key` each time), the animation plays on every mount. The 200ms slide-from-left + fade-in signals "something new appeared."

No exit animation. The block still vanishes instantly on approve — this is acceptable because the entry animation on the next prompt provides sufficient visual distinction, and adding exit animations would require delayed unmount state management for diminishing returns.

### 2. Sequence Counter Badge

A small badge like `"2 of 3"` displayed next to the risk tier badge on pending approval prompts.

**Data flow:**

- The `tool_calls` SSE event sends the entire batch before any execution starts. These are stored on `message.inlineToolCalls[]`.
- Approvals are sequential (backend `for...of` loop with `await`), so only one is pending at a time.
- `ChatMessage.tsx` computes the position by examining `message.inlineToolCalls`:
  - **`approvalTotal`** = count of `inlineToolCalls` entries that have a `riskTier` property (those requiring approval)
  - **`approvalIndex`** = count of those that are already `"done"` or `"error"` + 1
- Only passed when `approvalTotal > 1` (single approvals don't need a counter).

**Rendering:**

- `ToolCallInline.tsx` accepts optional `approvalIndex?: number` and `approvalTotal?: number` props.
- When both are provided, renders a `Badge size="xs" variant="light" color="gray"` with text `"2 of 3"` in the header row, next to the risk tier badge.

## Files Changed

| File | Change |
|------|--------|
| `src/components/chat/ToolCallInline.module.css` | Add `@keyframes approvalSlideIn`, apply to `[data-status="pending"]` |
| `src/components/chat/ToolCallInline.tsx` | Add `approvalIndex`/`approvalTotal` props, render counter Badge |
| `src/components/chat/ChatMessage.tsx` | Compute approval position from `inlineToolCalls`, pass to `ToolCallInline` |

No backend changes. No store changes. No new dependencies.

## Rejected Alternatives

**Option A (CSS-only):** Entry animation alone, no counter. Simpler but doesn't solve the "is this new?" confusion for users who aren't watching closely.

**Option C (Full transitions with exit animation):** Adds a fade-out before unmounting via delayed state. Smoothest visually but adds state management complexity, risk of stale state during the delay window, and ~150ms latency to the approval-to-execution path. Diminishing returns over Option B.
