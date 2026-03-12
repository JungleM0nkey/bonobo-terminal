# Terminal UX Overhaul — Spec Sheet

**Status**: Draft
**Date**: 2026-03-12
**Problem**: The terminal panel feels disjointed from the chat. Commands execute in a sandbox, results are mirrored to the terminal as static blocks, and the terminal sits empty most of the time. Users context-switch between chat (approvals, results) and the terminal (output) with no cohesion.

---

## Current Architecture (What We Have)

```
Chat Panel (left 50%)          Right Panel (right 50%)
┌──────────────────────┐       ┌──────────────────────┐
│  User message         │       │ [Terminal] [Knowledge]│
│  Assistant response   │       │                      │
│  ToolCallInline       │       │  xterm.js PTY        │
│    └─ Approve/Deny   │       │  (mostly empty)      │
│  Assistant continues  │       │                      │
│  ...                  │       │                      │
│                      │       │                      │
│  [ChatInput]         │       │  $ █                  │
└──────────────────────┘       └──────────────────────┘
```

### Execution Flow Today

1. Model generates `exec_command("ls -la")`
2. `chatOrchestrator` detects risk tier → sends approval request via WS
3. `ToolCallInline` renders in chat with Approve/Deny buttons
4. User clicks Approve (in chat panel)
5. `execCommand.ts` runs command via `runAsUser()` sandbox (NOT the PTY)
6. After completion, `mirrorToTerminal()` dumps formatted output to PTY display
7. Result also returned to chat as `ToolResultRenderer`

### Key Files

| File | Role |
|------|------|
| `server/src/tools/execCommand.ts` | Command execution + mirror to terminal |
| `server/src/services/ptyManager.ts` | PTY sessions, `writeOutput()` for mirroring |
| `server/src/services/sandbox.ts` | `runAsUser()` sandbox execution |
| `server/src/services/osc133Parser.ts` | Shell integration parser (exists, unused for context) |
| `server/src/ws/terminalHandler.ts` | PTY ↔ WebSocket bridge |
| `server/src/ws/approvalHandler.ts` | Tool approval flow |
| `src/components/chat/ToolCallInline.tsx` | Tool call card with approve/deny |
| `src/components/layout/RightPanel.tsx` | Tab panel (Terminal/Knowledge/Downloads/Screenshots) |
| `src/components/layout/AppLayout.tsx` | 50/50 split layout |
| `src/hooks/useTerminal.ts` | xterm.js setup + WebSocket connection |
| `src/hooks/useToolApproval.ts` | Approval WebSocket + store |

---

## Proposed Changes

### Phase 1: Inline Terminal Blocks in Chat (High Impact, Medium Effort)

**Goal**: When the model runs a command, show an embedded terminal-style output block directly in the chat — so users see results without switching tabs.

#### What Changes

**Frontend — `ToolCallInline.tsx` / new `TerminalResultBlock.tsx`**:
- When `toolCall.name` is `exec_command` and status is `done`, render a `TerminalResultBlock` instead of the generic `ToolResultRenderer`
- `TerminalResultBlock`:
  - Dark background (`#1a1b1e`) matching the terminal theme
  - Monospace font (JetBrains Mono)
  - Shows `$ command` in cyan, stdout in default, stderr in red
  - Collapsed by default if output > 15 lines, with "Show N more lines" toggle
  - Copy button for the output
  - Exit code badge (green for 0, red for non-zero)
  - Optional "Open in Terminal" link that auto-switches to Terminal tab
- Running state: show a mini animated terminal cursor or progress dots inside the block

**Backend — No changes needed** (result text already returned to chat in the correct format)

**Effort**: ~1-2 days
**Files touched**: `ToolCallInline.tsx`, new `TerminalResultBlock.tsx` + `.module.css`, `ToolResultRenderer.tsx`

---

### Phase 2: Terminal Tab Activity Indicator (Low Effort, Quick Win)

**Goal**: When terminal output arrives while user is on another tab, show a visual indicator.

#### What Changes

**Frontend — `RightPanel.tsx`**:
- Add a `hasNewOutput` state driven by PTY WebSocket data events
- When `activeTab !== "terminal"` and data arrives, show a pulsing dot on the Terminal tab
- Clear the dot when user switches to Terminal tab
- Optionally show a count of new output lines

**Frontend — `useTerminal.ts`**:
- Expose an `onActivity` callback or event that `RightPanel` can subscribe to
- Could use the Zustand store to track `terminalHasNewOutput: boolean`

**Effort**: ~0.5 days
**Files touched**: `RightPanel.tsx`, `appStore.ts` (new slice field), `useTerminal.ts`

---

### Phase 3: Terminal Context for the Model (Medium Impact, Medium Effort)

**Goal**: Feed recent terminal activity back to the model so it knows what the user has been doing manually in the terminal.

#### What Changes

**Backend — `chatOrchestrator.ts` / `systemPrompt.ts`**:
- Before each LLM call, grab last 20 lines of scrollback via `ptyManager.getScrollback(convId, 20)`
- If the scrollback differs from what was included in the previous turn, inject it as a system message:
  ```
  [Terminal Context — recent user activity]
  $ git status
  On branch main
  Changes not staged for commit:
    modified: server/src/index.ts
  ```
- Only include if scrollback is non-empty and has changed since last injection
- Cap at 500 tokens to avoid blowing context budget

**Backend — `osc133Parser.ts`** (optional enhancement):
- Wire the parser into `ptyManager.pipeOutput()` to capture structured command blocks
- Feed `getCommandBlocks(5)` instead of raw scrollback for cleaner context
- Requires shell integration hooks (already supported by the parser)

**Effort**: ~1-2 days
**Files touched**: `chatOrchestrator.ts`, `systemPrompt.ts`, `ptyManager.ts`, optionally `osc133Parser.ts`

---

### Phase 4: Command Preview & Approval in Terminal (Medium Effort)

**Goal**: Show a pending command preview in the terminal itself, so users see what's about to happen in context.

#### What Changes

**Backend — `execCommand.ts`**:
- Before requesting approval, mirror a "pending" block to the terminal:
  ```
  ──── AI: exec_command (pending) ────
  $ ls -la /tmp
  [awaiting approval...]
  ──────────────────────────
  ```
- On approval, update the block to show "executing..." then stream output
- On denial, update to show "[denied]"

**Frontend — `useTerminal.ts` / `terminalService.ts`**:
- Support control messages for approval state: `{ type: "tool_pending", command, toolCallId }`
- Could render a mini approve/deny prompt in the terminal via ANSI formatting
- Or just show the preview and keep approval buttons in chat

**Backend — `terminalHandler.ts`**:
- New control message types for tool lifecycle events
- Forward approval state changes to terminal WebSocket

**Effort**: ~2 days
**Files touched**: `execCommand.ts`, `approvalHandler.ts`, `terminalHandler.ts`, `terminalService.ts`

---

### Phase 5: Better Empty State (Quick Win)

**Goal**: Replace the blank terminal with useful context when idle.

#### What Changes

**Backend — `ptyManager.ts` or `terminalHandler.ts`**:
- On session creation, write a welcome banner:
  ```
  Bonobo Terminal — ubuntu 24.04 (detected)

  Tip: The AI assistant can run commands here.
       Try: "check disk space" or "show running processes"

  $ █
  ```
- Use detected distro (already available via `terminalHandler.ts` distro detection)
- Keep it brief — 3-4 lines max, dimmed color

**Effort**: ~0.5 days
**Files touched**: `terminalHandler.ts` or `ptyManager.ts`

---

### Phase 6: Auto-Switch to Terminal Tab (Quick Win)

**Goal**: When the model starts executing a command, automatically switch to the Terminal tab.

#### What Changes

**Frontend — `appStore.ts` / `RightPanel.tsx`**:
- Add `setActiveRightTab(tab: string)` action to the store
- When `useChat` receives a `tool_executing` SSE event for `exec_command`, call `setActiveRightTab("terminal")`
- Add a user preference: `autoSwitchToTerminal: boolean` (default true)
- Optionally: only auto-switch if terminal is not already visible

**Effort**: ~0.5 days
**Files touched**: `appStore.ts`, `RightPanel.tsx`, `useChat.ts`

---

## Phase Dependency Graph

```
Phase 1 (Inline Terminal Blocks)  ──── standalone, biggest UX win
Phase 2 (Tab Activity Indicator)  ──── standalone, quick win
Phase 3 (Terminal Context)        ──── standalone, improves model quality
Phase 4 (Command Preview)         ──── builds on Phase 2 patterns
Phase 5 (Better Empty State)      ──── standalone, quick win
Phase 6 (Auto-Switch Tab)         ──── standalone, quick win
```

All phases are independent. Recommended order: **1 → 5 → 2 → 6 → 3 → 4**

---

## Implementation Priority Matrix

| Phase | Impact | Effort | Priority |
|-------|--------|--------|----------|
| 1. Inline Terminal Blocks | High | Medium | P0 — do first |
| 5. Better Empty State | Low-Med | Low | P1 — quick win |
| 2. Tab Activity Indicator | Medium | Low | P1 — quick win |
| 6. Auto-Switch Tab | Medium | Low | P1 — quick win |
| 3. Terminal Context | Medium | Medium | P2 — quality improvement |
| 4. Command Preview | Medium | Medium | P3 — polish |

---

## Design Constraints

- **No new dependencies**: Use xterm.js theming for terminal blocks (already have the theme values), Mantine for UI
- **Token budget**: Terminal context injection must not exceed 500 tokens (Phase 3)
- **Backwards compatible**: All phases are additive — no existing behavior removed
- **Performance**: Terminal blocks in chat must use virtualization if conversation is long (reuse existing `ChatMessages` scroll behavior)
- **Dark/light theme**: Terminal blocks should match the terminal theme regardless of app theme (dark bg always, like code blocks)

---

## Out of Scope (Future)

- **Terminal-first mode** (natural language in terminal) — requires rethinking the entire UX paradigm
- **Executing through real PTY** instead of sandbox — security implications need separate design
- **Multi-terminal sessions** — one terminal per conversation is sufficient for now
- **Terminal sharing / collaboration** — not needed for single-user local app
