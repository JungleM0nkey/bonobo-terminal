# Frontend Architectural Refactoring

**Date**: 2026-04-02
**Prior Art**: `2026-03-31-frontend-tech-debt-roadmap.md` (tactical fixes — stability, leaks, perf, TS hardening)
**Scope**: Structural/architectural refactoring — store decomposition, event bus, component extraction, shared patterns
**Approach**: 7 phases, each independently deployable. Sequenced after the March 31 roadmap.
**Prerequisite**: March 31 Phase 1 (error boundaries, hydration race, localStorage safety) must be complete before starting this work. Those fixes prevent data loss during the larger restructuring.

---

## Rollback Strategy

Each phase committed as a single commit group. `git revert <phase-commit>` to roll back any phase. Phases are independently revertible.

---

## Codebase Snapshot (at time of audit)

| Metric | Value |
|--------|-------|
| Frontend TS/TSX | ~20,800 LOC |
| CSS modules | 56 files, ~9,700 LOC |
| Components | ~80 files across 7 directories |
| Largest component | `UpdatePanel.tsx` (760 LOC) |
| Zustand store | 1 monolithic store (394 LOC) |
| Custom events (`ta:*`) | 6 distinct events across 14 files |
| `apiFetch` call sites | 97 across 30 files |
| `useAppStore` selector sites | 84 across 27 files |
| `createPortal` modal files | 8 files with duplicated escape/backdrop logic |

---

## Phase 1: Event Bus Cleanup

**Goal**: Replace 5 of the 6 `ta:*` custom window events with Zustand store subscriptions. Keep `ta:auth-required` on `window.dispatchEvent` since it fires from `api.ts` (non-React context).

**Estimated effort: 1-2 hours**

### Events to Migrate

| Event | Producer | Consumer | New Mechanism |
|-------|----------|----------|---------------|
| `ta:memory-saved` | `streamCallbacks.ts` | `KnowledgeView.tsx` | Counter `memorySavedSeq` in UI store |
| `ta:message-complete` | `streamCallbacks.ts` | `MemoryGraphView.tsx` | Counter `messageCompleteSeq` in UI store |
| `ta:preset-changed` | `ModelPanel.tsx` | `KnowledgeMapView.tsx`, `ToolBudgetBar.tsx` | Counter `presetChangedSeq` in UI store |
| `ta:knowledge-updated` | `knowledgeCommands.ts` | `KnowledgeView.tsx` | Counter `knowledgeUpdatedSeq` in UI store |
| `ta:scroll-to-message` | `MemoryGraphView.tsx` | `ChatMessages.tsx` | `scrollToMessageId` field in UI store |

### Mechanism

Each counter is a monotonically increasing integer. Producers call `increment()` actions (e.g., `useUIStore.getState().signalMemorySaved()`). Consumers subscribe with `useEffect` on the counter value. This gives the same "signal" semantics as events but is type-safe, traceable in devtools, and testable.

`scrollToMessageId` is a string field (message ID) set by the producer and cleared by the consumer after scrolling.

### `ta:auth-required` — Kept as Window Event

Fires from `api.ts` and `chatService.ts`, both outside React component lifecycle. Wrap in typed helpers:

```typescript
// src/utils/events.ts
export function onAuthRequired(handler: () => void): () => void {
  window.addEventListener("ta:auth-required", handler);
  return () => window.removeEventListener("ta:auth-required", handler);
}
export function emitAuthRequired(): void {
  window.dispatchEvent(new CustomEvent("ta:auth-required"));
}
```

Consumers import typed functions instead of string literals.

### Files Touched

~14 files. No behavioral change.

---

## Phase 2: Full Store Split

**Goal**: Decompose `appStore.ts` (394 LOC, 5 conceptual slices) into 5 focused Zustand stores. Eliminates cross-slice re-renders and makes each domain testable in isolation.

**Estimated effort: 3-4 hours**

### New Stores

| Store | File | State It Owns | Persisted? |
|-------|------|---------------|------------|
| `useSettingsStore` | `stores/settingsStore.ts` | `model`, `presetLabel`, `authToken`, `username` + setters | Yes (localStorage via Zustand `persist`) |
| `useConversationStore` | `stores/conversationStore.ts` | `conversations` Map, `activeConversationId`, all message mutation helpers (`updateConv`, `updateLastMsg`, `addMessage`, `updateLastMessage`, `updateLastMessageThinking`, `removeLastMessage`, `addLastMessageToolCalls`, `updateLastMessageToolResult`, `updateToolCallProgress`, `updateLastMessageTokenStats`, `updateLastMessageSources`) | No (Dexie handles persistence) |
| `useUIStore` | `stores/uiStore.ts` | Sidebar/settings/resources open state, `streamingConversations`, llama status + error, preset meta flags (`presetIsRemote`, `presetSupportsVision`, `presetProvider`, `presetPricing`, `syntheticQuota`), diagram panel, toast, recording, `activeRightTab`, `terminalHasNewOutput`, streaming stats, event signal counters (from Phase 1) | No |
| `useToolStore` | `stores/toolStore.ts` | `pendingApprovals`, `toolResults`, `sudoPrompt` | No |
| `useDownloadStore` | `stores/downloadStore.ts` | `downloads` Map + CRUD (`addDownload`, `updateDownload`, `removeDownload`, `clearDownloads`) | No |

### Migration Strategy

1. Create new store files alongside `appStore.ts`
2. Add barrel re-export `stores/index.ts`
3. Migrate consumers file-by-file — each file switches from `useAppStore(s => s.X)` to the specific store import
4. Delete `appStore.ts` once all 30 consumer files are migrated

### Cross-Store Access

A few places need state from multiple stores:
- `streamCallbacks.ts` reads `presetIsRemote` from UI store + updates messages in conversation store
- `useChatActions.ts` creates conversations + sets UI state
- `ChatPanel.tsx` reads conversation + UI + streaming state

These use `useXStore.getState()` for imperative access or multiple `useXStore()` calls for reactive subscriptions. No coupling between store definitions.

### `useShallow` for Multi-Field Selectors

Where a component reads 3+ fields from one store, use `useShallow` to avoid re-renders on unrelated fields within that store. Priority: `ChatInput.tsx` (already done), `StatusBar.tsx`, `ChatPanel.tsx`, `ModelPanel.tsx`.

### Files Touched

~30 files, all mechanical find-and-replace. No behavioral change.

---

## Phase 3: ModalPortal Extraction

**Goal**: Extract shared modal/overlay pattern from 8 files into a reusable `<ModalPortal>` component.

**Estimated effort: 1-2 hours**

### Component

**File**: `src/components/shared/ModalPortal.tsx` (~30 LOC)

**API**:
```tsx
<ModalPortal open={boolean} onClose={() => void}>
  <div className={classes.myModal}>
    {/* content */}
  </div>
</ModalPortal>
```

**What it handles:**
- `createPortal` to `document.body`
- Backdrop overlay with click-to-close (only on direct `mouseDown` on backdrop, not bubbled clicks)
- Escape key listener (add on mount, remove on cleanup)
- Render nothing when `open=false`

**What it does NOT handle:**
- Styling of modal content (each consumer keeps its own CSS)
- Focus trapping (not needed — these are all simple forms/confirmations)
- Animation (none of the current modals animate)

### Consumers to Migrate

| File | Current Portal Pattern |
|------|----------------------|
| `ExternalSourceSettings.tsx` | `AddSourceModal` |
| `McpServerSettings.tsx` | Add/edit modal |
| `InfrastructureSettings.tsx` | SSH add modal |
| `EnvironmentSettings.tsx` | Environment modal |
| `CliToolSettings.tsx` | CLI tool modal |
| `StreamingMarkdown.tsx` | `LinkConfirmModal` |
| `ChatTabBar.tsx` | Context menu portal |
| `ResourcesOverlay.tsx` | Overlay portal |

Each migration removes ~10-15 lines of duplicated escape/backdrop handler boilerplate per file. Total reduction: ~80-120 LOC.

---

## Phase 4: ModelPanel Decomposition

**Goal**: Break `ModelPanel.tsx` (736 LOC, 15 `useState`, 10 `useEffect`) into focused sub-components.

**Estimated effort: 2-3 hours**

### Extracted Components

| Component | File | Contents | ~LOC |
|-----------|------|----------|------|
| `PresetCard` | `settings/PresetCard.tsx` | Single preset button: name, tags, speed, context, file size, description, active badge, loading bar. Shared between local and remote via `mode` prop. | ~60 |
| `ResourceBar` | `settings/ResourceBar.tsx` | VRAM/RAM progress tracks (model + system), usage labels, start/stop/restart/speed-test action buttons. | ~90 |
| `CrashHistoryPanel` | `settings/CrashHistoryPanel.tsx` | Latest crash signal/uptime/preset, expandable history list. | ~50 |
| `ProviderGroup` | `settings/ProviderGroup.tsx` | Collapsible provider header with status dot, usage summary, quota text. Renders remote `PresetCard` list. | ~80 |

### What Stays in `ModelPanel.tsx`

- Data fetching (`fetchState`, `fetchProviderStatuses`, usage refresh effects)
- `handleSwap` action
- Top-level layout: local mode renders active `PresetCard` + `ResourceBar` + inactive list; remote mode renders `ProviderGroup`s
- ~250 LOC after extraction (down from 736)

### Props vs. Context

Plain props. Each extracted component needs 3-5 props — not enough to justify a context provider.

### PresetCard Unification

The current code has two separate render paths for local (inline `renderCard` closure at line 357) and remote (inline JSX at line 679) that are ~80% identical. `PresetCard` unifies them with a `mode: "local" | "remote"` prop controlling the minor differences:
- Local: shows file size, measured speed
- Remote: shows per-token cost, provider name

---

## Phase 5: API Fetch Consolidation

**Goal**: Reduce boilerplate across 97 `apiFetch` call sites with a typed helper.

**Estimated effort: 1-2 hours**

### `fetchJson<T>` Helper

Added to `services/api.ts`:

```typescript
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const res = await apiFetch(url, init);
  if (!res.ok) return null;
  return res.json() as Promise<T>;
}
```

Replaces the pattern `apiFetch(url).then(r => r.ok ? r.json() : null).catch(() => null)` which appears ~40 times. Error logging stays at call sites where it matters.

### No Hook Library

TanStack Query would add a dependency and a paradigm shift for marginal benefit. The app doesn't need cache invalidation or deduplication beyond what polling already provides. Most fetches are inside `useCallback`s or `useEffect`s with specific refresh triggers, which don't map cleanly to a declarative query hook.

### Migration

Incremental, file-by-file. Priority files:
1. `ExternalSourceSettings.tsx` (10 sites)
2. `KnowledgeView.tsx` (9 sites)
3. `downloadService.ts` (8 sites)
4. `screenshotService.ts` (6 sites)
5. `ModelPanel.tsx` (5 sites)

---

## Phase 6: SSE Callback Cleanup

**Goal**: Reduce duplication in `streamCallbacks.ts` (211 LOC) where `onDone`, `onError`, and `onAuthError` share identical cleanup logic.

**Estimated effort: 1 hour**

### Extract `flushAndCleanup`

```typescript
function flushAndCleanup(
  state: StreamState,
  conversationId: string,
  abortControllers: Map<string, AbortController>,
): void {
  if (state.rafId !== null) { cancelAnimationFrame(state.rafId); state.rafId = null; }
  if (state.contentDirty) {
    useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
  }
  if (state.thinkingDirty) {
    useConversationStore.getState().updateLastMessageThinking(conversationId, state.accumulatedThinking);
  }
  useUIStore.getState().setStreaming(conversationId, false);
  abortControllers.delete(conversationId);
}
```

### Extract `persistLastAssistantMessage`

```typescript
function persistLastAssistantMessage(conversationId: string): void {
  const conv = useConversationStore.getState().conversations.get(conversationId);
  if (conv && conv.messages.length > 0) {
    const lastMsg = conv.messages[conv.messages.length - 1];
    if (lastMsg.role === "assistant") {
      storageService.saveMessage(conversationId, lastMsg);
    }
  }
}
```

### Result

- `onDone`: calls `flushAndCleanup()`, extracts sources, calls `persistLastAssistantMessage()`, signals `messageCompleteSeq`. ~12 lines (down from ~28).
- `onError`: calls `flushAndCleanup()`, injects error block, marks stuck tools as errored, calls `persistLastAssistantMessage()`. ~15 lines (down from ~30).
- `onAuthError`: calls `flushAndCleanup()`, injects auth error block. ~8 lines (down from ~12).

Total: 211 LOC down to ~160 LOC.

---

## Phase 7: Quality of Life

**Goal**: Smaller cleanups that improve readability and maintainability.

**Estimated effort: 2-3 hours**

### 7.1 StreamingMarkdown Mermaid Toolbar — React-ify

Replace the `MutationObserver` + imperative DOM manipulation (lines 191-289 of `StreamingMarkdown.tsx`, ~100 LOC) with a `useLayoutEffect` that queries rendered mermaid containers and mounts React toolbar components via `createRoot`. Falls back gracefully if Streamdown changes its DOM structure. Result: ~40 LOC of React replacing ~100 LOC of imperative DOM code.

### 7.2 ChatInput Banner Extraction

Extract the 60-line IIFE at `ChatInput.tsx:273` into a `<ModelStatusBanner>` component.

Props: `llamaStatus`, `llamaError`, `presetIsRemote`, `presetLabel`, `bannerFlash`, `pickerOpen`, `onPickerToggle`, action callbacks.

Purely structural — no behavior change.

### 7.3 Shared API Response Types

Move inline type definitions into `src/types/api.ts`:
- `ResourcesOverlay.tsx`: `HostMetrics`, `ProcessInfo`, `GpuInfo`, `CpuInfo`, `DiskInfo`, `NetworkInfo` (~50 lines)
- `ExternalSourceSettings.tsx`: `McpServerInfo`, `OcliProfile`, `Mcp2cliSource`, `CliToolLayerStatus` (~30 lines)
- `ModelPanel.tsx` (via `modelPanelTypes.ts`): `ProviderStatus` (~5 lines, currently only used in ModelPanel but will be useful after `ProviderGroup` extraction)

Types that are already in `modelPanelTypes.ts` (`CrashRecord`, `ModelPreset`, etc.) stay there — they're specific to the model panel domain.

### 7.4 Type the `ta:auth-required` Event

Already covered in Phase 1 (`src/utils/events.ts` typed helpers). Listed here for completeness since it's the one window event we keep.

---

## Phase Summary

| Phase | Focus | Effort | Files | Impact |
|-------|-------|--------|-------|--------|
| 1 | Event bus cleanup | 1-2h | ~14 | Type-safe signals, eliminates invisible event coupling |
| 2 | Full store split | 3-4h | ~30 | Eliminates cross-slice re-renders, domain isolation |
| 3 | ModalPortal extraction | 1-2h | 9 (1 new + 8 migrated) | ~100 LOC reduction, consistent modal behavior |
| 4 | ModelPanel decomposition | 2-3h | 5 (4 new + 1 simplified) | 736 LOC down to ~250, reusable PresetCard |
| 5 | API fetch consolidation | 1-2h | ~15 | ~40 call sites simplified, typed responses |
| 6 | SSE callback cleanup | 1h | 1 | 211 LOC down to ~160, clearer error paths |
| 7 | Quality of life | 2-3h | ~6 | Mermaid toolbar React-ified, banner extracted, shared types |

**Total estimated effort: 11-17 hours across all phases.**

---

## Verification

After each phase, verify:

1. `cd src && ../node_modules/.bin/tsc --noEmit -p tsconfig.json` — no new TS errors
2. `bun run build` — production build succeeds
3. Manual smoke test: load app, switch conversations, stream a response, open settings, switch model, open memory graph, approve a tool call, check downloads panel
4. Check browser DevTools console for unhandled rejections or missing event handlers
5. For Phase 2 specifically: verify Zustand devtools show 5 separate stores with correct state ownership
