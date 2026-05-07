# Frontend Architectural Refactoring — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decompose the frontend monolithic store, replace custom events with typed signals, extract shared patterns, and break apart oversized components.

**Architecture:** 7 sequential phases — event bus cleanup, store split into 5 Zustand stores, ModalPortal extraction, ModelPanel decomposition, API fetch helper, SSE callback dedup, and quality-of-life cleanups. Each phase is one commit group, independently revertible.

**Tech Stack:** React 19, Zustand 5, Mantine 8, TypeScript 5.9, Vite 6, Bun

**Spec:** `docs/superpowers/specs/2026-04-02-frontend-architectural-refactoring-design.md`

---

## File Map

### New Files

| File | Purpose |
|------|---------|
| `src/utils/events.ts` | Typed `ta:auth-required` emitter/listener helpers |
| `src/stores/settingsStore.ts` | Auth token, model, preset label, username |
| `src/stores/conversationStore.ts` | Conversations Map, message mutations |
| `src/stores/uiStore.ts` | UI state, llama status, preset meta, signal counters |
| `src/stores/toolStore.ts` | Pending approvals, tool results, sudo prompt |
| `src/stores/downloadStore.ts` | Downloads Map + CRUD |
| `src/stores/index.ts` | Barrel re-export for all stores |
| `src/components/shared/ModalPortal.tsx` | Shared portal with escape + backdrop handlers |
| `src/components/shared/ModalPortal.module.css` | Backdrop overlay styles |
| `src/components/settings/PresetCard.tsx` | Single preset button (local + remote) |
| `src/components/settings/ResourceBar.tsx` | VRAM/RAM tracks + model actions |
| `src/components/settings/CrashHistoryPanel.tsx` | Crash signal/uptime + expandable history |
| `src/components/settings/ProviderGroup.tsx` | Remote provider header + preset list |
| `src/types/api.ts` | Shared API response types |

### Modified Files (by phase)

**Phase 1 (Event Bus):** `src/utils/streamCallbacks.ts`, `src/hooks/useLlamaStatus.ts`, `src/components/settings/ModelPanel.tsx`, `src/services/slashCommands/knowledgeCommands.ts`, `src/services/api.ts`, `src/services/chatService.ts`, `src/components/knowledge/KnowledgeView.tsx`, `src/components/knowledge-map/KnowledgeMapView.tsx`, `src/components/memory-graph/MemoryGraphView.tsx`, `src/components/chat/ChatMessages.tsx`, `src/components/settings/ToolBudgetBar.tsx`, `src/components/settings/SettingsDrawer.tsx`

**Phase 2 (Store Split):** `src/stores/appStore.ts` (deleted), all ~30 files importing `useAppStore`

**Phase 3 (ModalPortal):** 8 consumer files listed in spec + 1 new component

**Phase 4 (ModelPanel):** `src/components/settings/ModelPanel.tsx` + 4 new component files

**Phase 5 (API Fetch):** `src/services/api.ts` + ~15 high-frequency consumers

**Phase 6 (SSE Cleanup):** `src/utils/streamCallbacks.ts`

**Phase 7 (QoL):** `src/components/chat/StreamingMarkdown.tsx`, `src/components/chat/ChatInput.tsx`, various type-moving files

---

## Task 1: Create Typed Event Helpers

**Phase:** 1 — Event Bus Cleanup
**Files:**
- Create: `src/utils/events.ts`

- [ ] **Step 1: Create `src/utils/events.ts`**

```typescript
// src/utils/events.ts

/**
 * Typed wrapper for the ta:auth-required window event.
 * This is the only custom event that stays on window.dispatchEvent
 * because it fires from non-React code (api.ts, chatService.ts).
 */

export function onAuthRequired(handler: () => void): () => void {
  window.addEventListener("ta:auth-required", handler);
  return () => window.removeEventListener("ta:auth-required", handler);
}

export function emitAuthRequired(): void {
  window.dispatchEvent(new CustomEvent("ta:auth-required"));
}
```

- [ ] **Step 2: Replace `ta:auth-required` string literals in producers**

In `src/services/api.ts` line 41, replace:
```typescript
window.dispatchEvent(new CustomEvent("ta:auth-required"));
```
with:
```typescript
import { emitAuthRequired } from "../utils/events.js";
// ... inside apiFetch:
emitAuthRequired();
```

In `src/services/chatService.ts` lines 197 and 243, replace both:
```typescript
window.dispatchEvent(new CustomEvent("ta:auth-required"));
```
with:
```typescript
import { emitAuthRequired } from "../utils/events.js";
// ... at both sites:
emitAuthRequired();
```

- [ ] **Step 3: Replace `ta:auth-required` string literal in consumer**

In `src/components/settings/SettingsDrawer.tsx` lines 97-105, replace:
```typescript
useEffect(() => {
  const handler = () => {
    useAppStore.setState({ settingsRequestedTab: "general" });
    if (!useAppStore.getState().settingsOpen) {
      toggleSettings();
    }
  };
  window.addEventListener("ta:auth-required", handler);
  return () => window.removeEventListener("ta:auth-required", handler);
}, [toggleSettings]);
```
with:
```typescript
import { onAuthRequired } from "../../utils/events.js";
// ...
useEffect(() => {
  return onAuthRequired(() => {
    useAppStore.setState({ settingsRequestedTab: "general" });
    if (!useAppStore.getState().settingsOpen) {
      toggleSettings();
    }
  });
}, [toggleSettings]);
```

- [ ] **Step 4: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: No new errors.

- [ ] **Step 5: Commit**

```bash
git add src/utils/events.ts src/services/api.ts src/services/chatService.ts src/components/settings/SettingsDrawer.tsx
git commit -m "refactor: type ta:auth-required event with helper functions"
```

---

## Task 2: Add Signal Counters to appStore

**Phase:** 1 — Event Bus Cleanup
**Files:**
- Modify: `src/stores/appStore.ts`

This task adds the signal counter fields and actions to the existing store. Phase 2 will later move them into `uiStore.ts`.

- [ ] **Step 1: Add signal state and actions to UISlice interface**

In `src/stores/appStore.ts`, add to the `UISlice` interface (after `clearToast`):

```typescript
  /** Signal counters — replace ta:* custom window events. Consumers useEffect on value. */
  memorySavedSeq: number;
  messageCompleteSeq: number;
  presetChangedSeq: number;
  knowledgeUpdatedSeq: number;
  llamaOnlineSeq: number;
  scrollToMessageIndex: number | null;
  signalMemorySaved: () => void;
  signalMessageComplete: () => void;
  signalPresetChanged: () => void;
  signalKnowledgeUpdated: () => void;
  signalLlamaOnline: () => void;
  scrollToMessage: (index: number) => void;
  clearScrollToMessage: () => void;
```

- [ ] **Step 2: Add initial values and implementations**

In the `create` body, after the `clearToast` implementation:

```typescript
      // Signal counters (replace window custom events)
      memorySavedSeq: 0,
      messageCompleteSeq: 0,
      presetChangedSeq: 0,
      knowledgeUpdatedSeq: 0,
      llamaOnlineSeq: 0,
      scrollToMessageIndex: null,
      signalMemorySaved: () => set((s) => ({ memorySavedSeq: s.memorySavedSeq + 1 })),
      signalMessageComplete: () => set((s) => ({ messageCompleteSeq: s.messageCompleteSeq + 1 })),
      signalPresetChanged: () => set((s) => ({ presetChangedSeq: s.presetChangedSeq + 1 })),
      signalKnowledgeUpdated: () => set((s) => ({ knowledgeUpdatedSeq: s.knowledgeUpdatedSeq + 1 })),
      signalLlamaOnline: () => set((s) => ({ llamaOnlineSeq: s.llamaOnlineSeq + 1 })),
      scrollToMessage: (index) => set({ scrollToMessageIndex: index }),
      clearScrollToMessage: () => set({ scrollToMessageIndex: null }),
```

- [ ] **Step 3: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`
Expected: No new errors.

- [ ] **Step 4: Commit**

```bash
git add src/stores/appStore.ts
git commit -m "refactor: add signal counters to appStore for event bus migration"
```

---

## Task 3: Migrate Producers to Signal Counters

**Phase:** 1 — Event Bus Cleanup
**Files:**
- Modify: `src/utils/streamCallbacks.ts`
- Modify: `src/hooks/useLlamaStatus.ts`
- Modify: `src/components/settings/ModelPanel.tsx`
- Modify: `src/services/slashCommands/knowledgeCommands.ts`

- [ ] **Step 1: Migrate `ta:memory-saved` producer in `streamCallbacks.ts`**

At line 86, replace:
```typescript
        window.dispatchEvent(new CustomEvent("ta:memory-saved"));
```
with:
```typescript
        useAppStore.getState().signalMemorySaved();
```

- [ ] **Step 2: Migrate `ta:message-complete` producer in `streamCallbacks.ts`**

At line 174, replace:
```typescript
      window.dispatchEvent(new CustomEvent("ta:message-complete"));
```
with:
```typescript
      useAppStore.getState().signalMessageComplete();
```

- [ ] **Step 3: Migrate `ta:llama-online` producer in `useLlamaStatus.ts`**

At line 64, replace:
```typescript
                      window.dispatchEvent(new CustomEvent("ta:llama-online"));
```
with:
```typescript
                      useAppStore.getState().signalLlamaOnline();
```

- [ ] **Step 4: Migrate `ta:preset-changed` producer in `useLlamaStatus.ts`**

At line 74, replace:
```typescript
                      window.dispatchEvent(new CustomEvent("ta:preset-changed"));
```
with:
```typescript
                      useAppStore.getState().signalPresetChanged();
```

- [ ] **Step 5: Migrate `ta:preset-changed` producer in `ModelPanel.tsx`**

At line 278, replace:
```typescript
        window.dispatchEvent(new CustomEvent("ta:preset-changed"));
```
with:
```typescript
        useAppStore.getState().signalPresetChanged();
```

Add import if `useAppStore` isn't already imported (it is — line 24).

- [ ] **Step 6: Migrate `ta:knowledge-updated` producer in `knowledgeCommands.ts`**

At line 51, replace:
```typescript
    window.dispatchEvent(new CustomEvent("ta:knowledge-updated"));
```
with:
```typescript
    import { useAppStore } from "../../stores/appStore.js";
    // ... at line 51:
    useAppStore.getState().signalKnowledgeUpdated();
```

Note: Check if `useAppStore` is already imported. If not, add the import at top of file.

- [ ] **Step 7: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 8: Commit**

```bash
git add src/utils/streamCallbacks.ts src/hooks/useLlamaStatus.ts src/components/settings/ModelPanel.tsx src/services/slashCommands/knowledgeCommands.ts
git commit -m "refactor: migrate event producers to store signal counters"
```

---

## Task 4: Migrate Consumers to Signal Counters

**Phase:** 1 — Event Bus Cleanup
**Files:**
- Modify: `src/components/knowledge/KnowledgeView.tsx`
- Modify: `src/components/knowledge-map/KnowledgeMapView.tsx`
- Modify: `src/components/memory-graph/MemoryGraphView.tsx`
- Modify: `src/components/chat/ChatMessages.tsx`
- Modify: `src/components/settings/ToolBudgetBar.tsx`

- [ ] **Step 1: Migrate `ta:memory-saved` + `ta:knowledge-updated` consumers in `KnowledgeView.tsx`**

Replace the useEffect at lines 234-243:
```typescript
  useEffect(() => {
    const refreshMemories = () => { fetchMemories().then(setMemories).catch(() => {}); };
    const refreshDocs = () => { fetchDocuments().then(setDocuments).catch(() => {}); };
    window.addEventListener("ta:memory-saved", refreshMemories);
    window.addEventListener("ta:knowledge-updated", refreshDocs);
    return () => {
      window.removeEventListener("ta:memory-saved", refreshMemories);
      window.removeEventListener("ta:knowledge-updated", refreshDocs);
    };
  }, []);
```
with:
```typescript
  const memorySavedSeq = useAppStore((s) => s.memorySavedSeq);
  const knowledgeUpdatedSeq = useAppStore((s) => s.knowledgeUpdatedSeq);

  useEffect(() => {
    if (memorySavedSeq > 0) fetchMemories().then(setMemories).catch(() => {});
  }, [memorySavedSeq]);

  useEffect(() => {
    if (knowledgeUpdatedSeq > 0) fetchDocuments().then(setDocuments).catch(() => {});
  }, [knowledgeUpdatedSeq]);
```

Add `useAppStore` import if not present.

- [ ] **Step 2: Migrate `ta:preset-changed` + `ta:llama-online` consumers in `KnowledgeMapView.tsx`**

Replace the useEffect at lines 98-107:
```typescript
  useEffect(() => {
    const refresh = () => fetchData();
    window.addEventListener("ta:llama-online", refresh);
    window.addEventListener("ta:preset-changed", refresh);
    return () => {
      window.removeEventListener("ta:llama-online", refresh);
      window.removeEventListener("ta:preset-changed", refresh);
    };
  }, [fetchData]);
```
with:
```typescript
  const llamaOnlineSeq = useAppStore((s) => s.llamaOnlineSeq);
  const presetChangedSeq = useAppStore((s) => s.presetChangedSeq);

  useEffect(() => {
    if (llamaOnlineSeq > 0 || presetChangedSeq > 0) fetchData();
  }, [llamaOnlineSeq, presetChangedSeq, fetchData]);
```

Add `import { useAppStore } from "../../stores/appStore.js";` if not present.

- [ ] **Step 3: Migrate `ta:message-complete` consumer in `MemoryGraphView.tsx`**

Replace the useEffect at lines 456-463:
```typescript
  useEffect(() => {
    const handler = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(fetchGraph, GRAPH_POST_RESPONSE_MS);
    };
    window.addEventListener("ta:message-complete", handler);
    return () => window.removeEventListener("ta:message-complete", handler);
  }, [fetchGraph]);
```
with:
```typescript
  const messageCompleteSeq = useAppStore((s) => s.messageCompleteSeq);

  useEffect(() => {
    if (messageCompleteSeq > 0) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(fetchGraph, GRAPH_POST_RESPONSE_MS);
    }
  }, [messageCompleteSeq, fetchGraph]);
```

- [ ] **Step 4: Migrate `ta:scroll-to-message` in `MemoryGraphView.tsx` (producer) and `ChatMessages.tsx` (consumer)**

In `MemoryGraphView.tsx` line 472-476, replace:
```typescript
        window.dispatchEvent(
          new CustomEvent("ta:scroll-to-message", {
            detail: { index: n.messageIndex },
          }),
        );
```
with:
```typescript
        useAppStore.getState().scrollToMessage(n.messageIndex);
```

In `ChatMessages.tsx`, replace the useEffect at lines 47-68:
```typescript
  useEffect(() => {
    const handler = (e: Event) => {
      const { index } = (e as CustomEvent<{ index: number }>).detail;
      const vp = viewportRef.current;
      if (!vp || index < 0 || index >= messages.length) return;
      const children = vp.querySelectorAll("[data-message-index]");
      const target = children[index] as HTMLElement | undefined;
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.style.outline = "1px solid rgba(59,130,246,0.5)";
        target.style.outlineOffset = "-1px";
        setTimeout(() => {
          target.style.outline = "";
          target.style.outlineOffset = "";
        }, 2000);
      }
    };
    window.addEventListener("ta:scroll-to-message", handler);
    return () => window.removeEventListener("ta:scroll-to-message", handler);
  }, [messages.length]);
```
with:
```typescript
  const scrollToMessageIndex = useAppStore((s) => s.scrollToMessageIndex);
  const clearScrollToMessage = useAppStore((s) => s.clearScrollToMessage);

  useEffect(() => {
    if (scrollToMessageIndex == null) return;
    const vp = viewportRef.current;
    if (!vp || scrollToMessageIndex < 0 || scrollToMessageIndex >= messages.length) {
      clearScrollToMessage();
      return;
    }
    const children = vp.querySelectorAll("[data-message-index]");
    const target = children[scrollToMessageIndex] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.style.outline = "1px solid rgba(59,130,246,0.5)";
      target.style.outlineOffset = "-1px";
      setTimeout(() => {
        target.style.outline = "";
        target.style.outlineOffset = "";
      }, 2000);
    }
    clearScrollToMessage();
  }, [scrollToMessageIndex, clearScrollToMessage, messages.length]);
```

Add `import { useAppStore } from "../../stores/appStore.js";` to `ChatMessages.tsx` if not present.

- [ ] **Step 5: Migrate `ta:message-complete` consumer in `ToolBudgetBar.tsx`**

Replace the useEffect at lines 38-44:
```typescript
  useEffect(() => {
    fetchData();
    const handler = () => { fetchData(); };
    window.addEventListener("ta:message-complete", handler);
    return () => window.removeEventListener("ta:message-complete", handler);
  }, [fetchData]);
```
with:
```typescript
  const messageCompleteSeq = useAppStore((s) => s.messageCompleteSeq);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (messageCompleteSeq > 0) fetchData();
  }, [messageCompleteSeq, fetchData]);
```

Add `import { useAppStore } from "../../stores/appStore.js";` if not present.

- [ ] **Step 6: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 7: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 8: Commit Phase 1**

```bash
git add src/components/knowledge/KnowledgeView.tsx src/components/knowledge-map/KnowledgeMapView.tsx src/components/memory-graph/MemoryGraphView.tsx src/components/chat/ChatMessages.tsx src/components/settings/ToolBudgetBar.tsx
git commit -m "refactor: migrate all event consumers to store signal counters

Completes Phase 1 — event bus cleanup. All ta:* events except
ta:auth-required now use typed Zustand signal counters."
```

---

## Task 5: Create Individual Zustand Stores

**Phase:** 2 — Full Store Split
**Files:**
- Create: `src/stores/settingsStore.ts`
- Create: `src/stores/conversationStore.ts`
- Create: `src/stores/uiStore.ts`
- Create: `src/stores/toolStore.ts`
- Create: `src/stores/downloadStore.ts`
- Create: `src/stores/index.ts`

This is the largest task. Create all 5 stores at once, but do NOT modify any consumers yet.

- [ ] **Step 1: Create `src/stores/settingsStore.ts`**

```typescript
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { setAuthToken as setStoredToken } from "../services/api.js";

interface SettingsStore {
  model: string;
  presetLabel: string;
  authToken: string;
  username: string;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      model: "",
      presetLabel: "",
      authToken: "",
      username: "",
      setModel: (model, label?) => set({ model, presetLabel: label ?? model }),
      setAuthToken: (token) => {
        setStoredToken(token);
        set({ authToken: token });
      },
      setUsername: (name) => set({ username: name }),
    }),
    {
      name: "bonobo-terminal-settings",
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    },
  ),
);
```

- [ ] **Step 2: Create `src/stores/conversationStore.ts`**

```typescript
import { create } from "zustand";
import type { Conversation, ChatMessage, InlineToolCall, TokenStats, SourceCitation } from "../types/chat.js";

/* ── Mutation helpers ───────────────────────────── */

interface ConversationStore {
  activeConversationId: string | null;
  conversations: Map<string, Conversation>;
  setActiveConversation: (id: string | null) => void;
  addConversation: (conv: Conversation) => void;
  bulkAddConversations: (convs: Conversation[]) => void;
  removeConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  clearAllConversations: () => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateLastMessage: (conversationId: string, content: string) => void;
  updateLastMessageThinking: (conversationId: string, thinking: string) => void;
  removeLastMessage: (conversationId: string) => void;
  addLastMessageToolCalls: (conversationId: string, toolCalls: InlineToolCall[]) => void;
  updateLastMessageToolResult: (conversationId: string, toolCallId: string, result: string, status: "done" | "error") => void;
  updateToolCallProgress: (conversationId: string, toolCallId: string, progress: string) => void;
  updateLastMessageTokenStats: (conversationId: string, stats: TokenStats) => void;
  updateLastMessageSources: (conversationId: string, sources: SourceCitation[]) => void;
}

function updateConv(
  state: ConversationStore,
  conversationId: string,
  updater: (conv: Conversation) => { messages: ChatMessage[] } | null,
): Partial<ConversationStore> | typeof state {
  const conv = state.conversations.get(conversationId);
  if (!conv) return state;
  const result = updater(conv);
  if (!result) return state;
  const next = new Map(state.conversations);
  next.set(conversationId, { ...conv, ...result, updatedAt: Date.now() });
  return { conversations: next };
}

function updateLastMsg(
  state: ConversationStore,
  conversationId: string,
  updater: (msg: ChatMessage) => ChatMessage,
): Partial<ConversationStore> | typeof state {
  return updateConv(state, conversationId, (conv) => {
    if (conv.messages.length === 0) return null;
    const messages = [...conv.messages];
    messages[messages.length - 1] = updater(messages[messages.length - 1]);
    return { messages };
  });
}

export const useConversationStore = create<ConversationStore>()((set) => ({
  activeConversationId: null,
  conversations: new Map(),
  setActiveConversation: (id) => set({ activeConversationId: id }),
  addConversation: (conv) =>
    set((state) => {
      const next = new Map(state.conversations);
      next.set(conv.id, conv);
      return { conversations: next };
    }),
  bulkAddConversations: (convs) =>
    set((state) => {
      const next = new Map(state.conversations);
      for (const conv of convs) next.set(conv.id, conv);
      return { conversations: next };
    }),
  removeConversation: (id) =>
    set((state) => {
      const next = new Map(state.conversations);
      next.delete(id);
      return {
        conversations: next,
        activeConversationId: state.activeConversationId === id ? null : state.activeConversationId,
      };
    }),
  renameConversation: (id, title) =>
    set((state) => {
      const conv = state.conversations.get(id);
      if (!conv) return state;
      const next = new Map(state.conversations);
      next.set(id, { ...conv, title, updatedAt: Date.now() });
      return { conversations: next };
    }),
  clearAllConversations: () => set({ conversations: new Map(), activeConversationId: null }),
  addMessage: (conversationId, message) =>
    set((s) => updateConv(s, conversationId, (conv) => ({ messages: [...conv.messages, message] }))),
  updateLastMessage: (conversationId, content) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, content }))),
  updateLastMessageThinking: (conversationId, thinking) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, thinking }))),
  removeLastMessage: (conversationId) =>
    set((s) => updateConv(s, conversationId, (conv) =>
      conv.messages.length === 0 ? null : { messages: conv.messages.slice(0, -1) },
    )),
  addLastMessageToolCalls: (conversationId, toolCalls) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({
      ...m,
      inlineToolCalls: [...(m.inlineToolCalls ?? []), ...toolCalls],
    }))),
  updateLastMessageToolResult: (conversationId, toolCallId, result, status) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({
      ...m,
      inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
        tc.id === toolCallId
          ? { ...tc, status, ...(status === "error" ? { error: result } : { result }) }
          : tc,
      ),
    }))),
  updateToolCallProgress: (conversationId, toolCallId, progress) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({
      ...m,
      inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
        tc.id === toolCallId ? { ...tc, progress } : tc,
      ),
    }))),
  updateLastMessageTokenStats: (conversationId, stats) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, tokenStats: stats }))),
  updateLastMessageSources: (conversationId, sources) =>
    set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, sources }))),
}));
```

- [ ] **Step 3: Create `src/stores/uiStore.ts`**

```typescript
import { create } from "zustand";

interface UIStore {
  sidebarOpen: boolean;
  settingsOpen: boolean;
  settingsRequestedTab: string | null;
  streamingConversations: Set<string>;
  toastMessage: string | null;
  activeTools: string[];
  streamingTokens: number;
  streamingSpeed: number;
  contextUsed: number;
  contextMax: number;
  melmboxOnline: boolean | null;
  terminalHasNewOutput: boolean;
  resourcesOpen: boolean;
  recording: boolean;
  activeRightTab: string;
  llamaStatus: "stopped" | "starting" | "running" | "stopping" | "error";
  llamaError: string | null;
  presetIsRemote: boolean;
  presetSupportsVision: boolean;
  presetProvider: string | null;
  presetPricing: { inputPerMillion: number; outputPerMillion: number } | null;
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  presetSynced: boolean;
  diagramPanelSvg: string | null;

  // Signal counters (replace ta:* custom events)
  memorySavedSeq: number;
  messageCompleteSeq: number;
  presetChangedSeq: number;
  knowledgeUpdatedSeq: number;
  llamaOnlineSeq: number;
  scrollToMessageIndex: number | null;

  // Actions
  setPresetSynced: (synced: boolean) => void;
  toggleSidebar: () => void;
  toggleSettings: () => void;
  openSettingsTab: (tab: string) => void;
  toggleResources: () => void;
  setStreaming: (conversationId: string, streaming: boolean) => void;
  setActiveTools: (tools: string[]) => void;
  setStreamingStats: (stats: { tokens?: number; speed?: number; contextUsed?: number; contextMax?: number }) => void;
  setMelmboxOnline: (online: boolean | null) => void;
  setTerminalHasNewOutput: (has: boolean) => void;
  setActiveRightTab: (tab: string) => void;
  setLlamaStatus: (status: "stopped" | "starting" | "running" | "stopping" | "error", error?: string | null) => void;
  setPresetIsRemote: (remote: boolean) => void;
  setPresetSupportsVision: (vision: boolean) => void;
  setPresetProvider: (provider: string | null) => void;
  setPresetPricing: (pricing: { inputPerMillion: number; outputPerMillion: number } | null) => void;
  setActivePresetMeta: (meta: {
    isRemote: boolean;
    supportsVision: boolean;
    provider: string | null;
    pricing: { inputPerMillion: number; outputPerMillion: number } | null;
    contextSize: number | null;
    modelId: string;
    label: string;
  }) => void;
  setSyntheticQuota: (quota: { limit: number; requests: number; renewsAt: string } | null) => void;
  setRecording: (active: boolean) => void;
  showToast: (message: string) => void;
  clearToast: () => void;
  openDiagramPanel: (svg: string) => void;
  closeDiagramPanel: () => void;
  signalMemorySaved: () => void;
  signalMessageComplete: () => void;
  signalPresetChanged: () => void;
  signalKnowledgeUpdated: () => void;
  signalLlamaOnline: () => void;
  scrollToMessage: (index: number) => void;
  clearScrollToMessage: () => void;
}

export const useUIStore = create<UIStore>()((set) => ({
  sidebarOpen: false,
  settingsOpen: false,
  settingsRequestedTab: null,
  toastMessage: null,
  streamingConversations: new Set<string>(),
  activeTools: [],
  streamingTokens: 0,
  streamingSpeed: 0,
  contextUsed: 0,
  contextMax: 0,
  melmboxOnline: null,
  terminalHasNewOutput: false,
  resourcesOpen: false,
  recording: false,
  activeRightTab: "terminal",
  llamaStatus: "stopped",
  llamaError: null,
  presetIsRemote: false,
  presetSupportsVision: false,
  presetProvider: null,
  presetPricing: null,
  syntheticQuota: null,
  presetSynced: false,
  diagramPanelSvg: null,
  memorySavedSeq: 0,
  messageCompleteSeq: 0,
  presetChangedSeq: 0,
  knowledgeUpdatedSeq: 0,
  llamaOnlineSeq: 0,
  scrollToMessageIndex: null,

  setPresetSynced: (synced) => set({ presetSynced: synced }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
  openSettingsTab: (tab) => set({ settingsOpen: true, settingsRequestedTab: tab }),
  toggleResources: () => set((s) => ({ resourcesOpen: !s.resourcesOpen })),
  setStreaming: (conversationId, streaming) =>
    set((s) => {
      const next = new Set(s.streamingConversations);
      if (streaming) next.add(conversationId);
      else next.delete(conversationId);
      return { streamingConversations: next };
    }),
  setActiveTools: (tools) => set({ activeTools: tools }),
  setMelmboxOnline: (online) => set({ melmboxOnline: online }),
  setTerminalHasNewOutput: (has) => set({ terminalHasNewOutput: has }),
  setActiveRightTab: (tab) => set({ activeRightTab: tab, ...(tab === "terminal" ? { terminalHasNewOutput: false } : {}) }),
  setStreamingStats: (stats) =>
    set((s) => ({
      streamingTokens: stats.tokens ?? s.streamingTokens,
      streamingSpeed: stats.speed ?? s.streamingSpeed,
      contextUsed: stats.contextUsed ?? s.contextUsed,
      contextMax: stats.contextMax ?? s.contextMax,
    })),
  setLlamaStatus: (status, error) => set({ llamaStatus: status, llamaError: error ?? null }),
  setPresetIsRemote: (remote) => set({ presetIsRemote: remote }),
  setPresetSupportsVision: (vision) => set({ presetSupportsVision: vision }),
  setPresetProvider: (provider) => set({ presetProvider: provider }),
  setPresetPricing: (pricing) => set({ presetPricing: pricing }),
  setActivePresetMeta: (meta) =>
    set({
      presetIsRemote: meta.isRemote,
      presetSupportsVision: meta.supportsVision,
      presetProvider: meta.provider,
      presetPricing: meta.pricing,
      ...(meta.contextSize ? { contextMax: meta.contextSize } : {}),
    }),
  setSyntheticQuota: (quota) => set({ syntheticQuota: quota }),
  setRecording: (active) => set({ recording: active }),
  showToast: (message) => set({ toastMessage: message }),
  clearToast: () => set({ toastMessage: null }),
  openDiagramPanel: (svg) => set({ diagramPanelSvg: svg, activeRightTab: "diagram" }),
  closeDiagramPanel: () => set((s) => ({
    diagramPanelSvg: null,
    activeRightTab: s.activeRightTab === "diagram" ? "terminal" : s.activeRightTab,
  })),
  signalMemorySaved: () => set((s) => ({ memorySavedSeq: s.memorySavedSeq + 1 })),
  signalMessageComplete: () => set((s) => ({ messageCompleteSeq: s.messageCompleteSeq + 1 })),
  signalPresetChanged: () => set((s) => ({ presetChangedSeq: s.presetChangedSeq + 1 })),
  signalKnowledgeUpdated: () => set((s) => ({ knowledgeUpdatedSeq: s.knowledgeUpdatedSeq + 1 })),
  signalLlamaOnline: () => set((s) => ({ llamaOnlineSeq: s.llamaOnlineSeq + 1 })),
  scrollToMessage: (index) => set({ scrollToMessageIndex: index }),
  clearScrollToMessage: () => set({ scrollToMessageIndex: null }),
}));
```

Note: `setActivePresetMeta` updates UI store fields but also needs to update `model` and `presetLabel` in the settings store. This cross-store call will be handled at the consumer site (ModelPanel) — the UI store version only sets UI-owned fields.

- [ ] **Step 4: Create `src/stores/toolStore.ts`**

```typescript
import { create } from "zustand";
import type { ToolCall, ToolResult } from "../types/tools.js";

interface PendingToolCall {
  toolCall: ToolCall;
  resolve: (approved: boolean) => void;
}

interface PendingSudoRequest {
  requestId: string;
  command: string;
  resolve: (password: string | null) => void;
}

interface ToolStore {
  pendingApprovals: Map<string, PendingToolCall>;
  toolResults: ToolResult[];
  sudoPrompt: PendingSudoRequest | null;
  addPendingApproval: (toolCall: ToolCall, resolve: (approved: boolean) => void) => void;
  removePendingApproval: (toolCallId: string) => void;
  addToolResult: (result: ToolResult) => void;
  clearToolResults: () => void;
  setSudoPrompt: (prompt: PendingSudoRequest | null) => void;
}

export const useToolStore = create<ToolStore>()((set) => ({
  pendingApprovals: new Map(),
  toolResults: [],
  sudoPrompt: null,
  addPendingApproval: (toolCall, resolve) =>
    set((state) => {
      const next = new Map(state.pendingApprovals);
      next.set(toolCall.id, { toolCall, resolve });
      return { pendingApprovals: next };
    }),
  removePendingApproval: (toolCallId) =>
    set((state) => {
      const next = new Map(state.pendingApprovals);
      next.delete(toolCallId);
      return { pendingApprovals: next };
    }),
  addToolResult: (result) =>
    set((state) => ({ toolResults: [...state.toolResults, result] })),
  clearToolResults: () => set({ toolResults: [] }),
  setSudoPrompt: (prompt) => set({ sudoPrompt: prompt }),
}));
```

- [ ] **Step 5: Create `src/stores/downloadStore.ts`**

```typescript
import { create } from "zustand";
import type { DownloadItem } from "../types/downloads.js";

interface DownloadStore {
  downloads: Map<string, DownloadItem>;
  addDownload: (item: DownloadItem) => void;
  updateDownload: (id: string, update: Partial<DownloadItem>) => void;
  removeDownload: (id: string) => void;
  clearDownloads: () => void;
}

export const useDownloadStore = create<DownloadStore>()((set) => ({
  downloads: new Map(),
  addDownload: (item) =>
    set((state) => {
      const next = new Map(state.downloads);
      next.set(item.id, item);
      return { downloads: next };
    }),
  updateDownload: (id, update) =>
    set((state) => {
      const existing = state.downloads.get(id);
      if (!existing) return state;
      const next = new Map(state.downloads);
      next.set(id, { ...existing, ...update });
      return { downloads: next };
    }),
  removeDownload: (id) =>
    set((state) => {
      const next = new Map(state.downloads);
      next.delete(id);
      return { downloads: next };
    }),
  clearDownloads: () => set({ downloads: new Map() }),
}));
```

- [ ] **Step 6: Create `src/stores/index.ts`**

```typescript
export { useSettingsStore } from "./settingsStore.js";
export { useConversationStore } from "./conversationStore.js";
export { useUIStore } from "./uiStore.js";
export { useToolStore } from "./toolStore.js";
export { useDownloadStore } from "./downloadStore.js";
```

- [ ] **Step 7: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 8: Commit**

```bash
git add src/stores/settingsStore.ts src/stores/conversationStore.ts src/stores/uiStore.ts src/stores/toolStore.ts src/stores/downloadStore.ts src/stores/index.ts
git commit -m "refactor: create 5 individual Zustand stores (parallel to appStore)"
```

---

## Task 6: Migrate All Consumers to New Stores

**Phase:** 2 — Full Store Split
**Files:**
- Modify: All ~30 files importing `useAppStore`
- Delete: `src/stores/appStore.ts` (at the end)

This is a mechanical file-by-file migration. For each file, replace `useAppStore` imports with the specific store imports. The mapping is:

| Field(s) accessed | New store |
|-------------------|-----------|
| `model`, `presetLabel`, `authToken`, `username`, `setModel`, `setAuthToken`, `setUsername` | `useSettingsStore` |
| `conversations`, `activeConversationId`, `addMessage`, `updateLastMessage`, `removeLastMessage`, all `*Message*` helpers | `useConversationStore` |
| `sidebarOpen`, `settingsOpen`, `streaming*`, `llama*`, `preset*`, `melmbox*`, `toast*`, `recording`, `activeRightTab`, `diagram*`, `*Seq`, `scrollTo*`, `activeTools`, `context*` | `useUIStore` |
| `pendingApprovals`, `toolResults`, `sudoPrompt` | `useToolStore` |
| `downloads`, `addDownload`, `updateDownload`, `removeDownload`, `clearDownloads` | `useDownloadStore` |

- [ ] **Step 1: Migrate each consumer file**

For each of the ~30 files that import `useAppStore`:

1. Identify which fields/actions it accesses
2. Replace `import { useAppStore } from "../stores/appStore.js"` with the appropriate store imports from `"../stores/index.js"` (or individual store files)
3. Replace `useAppStore((s) => s.X)` with `useXStore((s) => s.X)`
4. Replace `useAppStore.getState().X` with `useXStore.getState().X`
5. Where a file accesses multiple stores, import multiple stores

**Priority order** (start with files that only use one store — easiest):
1. `useDownloads.ts` → `useDownloadStore` only
2. `useToolApproval.ts` → `useToolStore` + `useUIStore`
3. `useMelmboxStatus.ts` → `useUIStore` only
4. `useVram.ts` → no store changes needed (uses `apiFetch` only)
5. Continue through all remaining files...

**Special case — `setActivePresetMeta`:** In `ModelPanel.tsx`, the existing `setActivePresetMeta` sets fields across what are now two stores (`model`/`presetLabel` in settings, UI flags in UI store). Replace the single call with two:

```typescript
const setActivePresetMeta = useUIStore((s) => s.setActivePresetMeta);
const setModel = useSettingsStore((s) => s.setModel);

useEffect(() => {
  if (!activePreset) return;
  setActivePresetMeta({ /* UI fields only */ });
  setModel(activePreset.id, activePreset.label);
}, [activePreset, setActivePresetMeta, setModel]);
```

- [ ] **Step 2: Verify no imports of `appStore` remain**

Run: `grep -r "appStore" src/ --include="*.ts" --include="*.tsx" -l`
Expected: No files (or only `appStore.ts` itself if not yet deleted).

- [ ] **Step 3: Delete `src/stores/appStore.ts`**

- [ ] **Step 4: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 5: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 6: Commit Phase 2**

```bash
git add -A
git commit -m "refactor: migrate all consumers to split stores, delete appStore

Completes Phase 2 — full store split. 5 focused Zustand stores replace
the monolithic appStore. All 30+ consumer files updated."
```

---

## Task 7: Create ModalPortal Component

**Phase:** 3 — ModalPortal Extraction
**Files:**
- Create: `src/components/shared/ModalPortal.tsx`
- Create: `src/components/shared/ModalPortal.module.css`

- [ ] **Step 1: Create the shared directory and component**

```typescript
// src/components/shared/ModalPortal.tsx
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import classes from "./ModalPortal.module.css";

interface ModalPortalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function ModalPortal({ open, onClose, children }: ModalPortalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className={classes.overlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
```

- [ ] **Step 2: Create CSS module**

```css
/* src/components/shared/ModalPortal.module.css */
.overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
```

- [ ] **Step 3: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 4: Commit**

```bash
git add src/components/shared/ModalPortal.tsx src/components/shared/ModalPortal.module.css
git commit -m "refactor: add shared ModalPortal component"
```

---

## Task 8: Migrate All Modal Consumers to ModalPortal

**Phase:** 3 — ModalPortal Extraction
**Files:**
- Modify: `src/components/settings/ExternalSourceSettings.tsx`
- Modify: `src/components/settings/McpServerSettings.tsx`
- Modify: `src/components/settings/InfrastructureSettings.tsx`
- Modify: `src/components/settings/EnvironmentSettings.tsx`
- Modify: `src/components/settings/CliToolSettings.tsx`
- Modify: `src/components/chat/StreamingMarkdown.tsx`
- Modify: `src/components/chat/ChatTabBar.tsx`
- Modify: `src/components/chat/ResourcesOverlay.tsx`

For each file, the migration pattern is the same:

1. Remove `import { createPortal } from "react-dom";`
2. Add `import { ModalPortal } from "../shared/ModalPortal.js";` (adjust relative path)
3. Remove the `useEffect` that handles Escape key
4. Remove the `onMouseDown` handler on the backdrop div
5. Replace `{open && createPortal(<div className={classes.modalOverlay} ...>...</div>, document.body)}` with `<ModalPortal open={open} onClose={onClose}>...</ModalPortal>`

- [ ] **Step 1: Migrate `ExternalSourceSettings.tsx` (`AddSourceModal`)**

In the `AddSourceModal` function, remove:
- The `useEffect` at lines 367-372 (escape handler)
- The `createPortal` wrapper and `onMouseDown` handler on the overlay div

Replace the `return createPortal(...)` with:
```tsx
return (
  <ModalPortal open onClose={onClose}>
    <div className={classes.modal}>
      {/* existing modal content unchanged */}
    </div>
  </ModalPortal>
);
```

The parent `ExternalSourceSettings` already gates rendering with `{addModalOpen && <AddSourceModal .../>}`, so the `AddSourceModal` can use `open={true}` (it only mounts when needed). Alternatively, pass `addModalOpen` through and use `open={addModalOpen}`.

- [ ] **Step 2: Migrate remaining 7 files using the same pattern**

Apply the identical transformation to each file. Each removes ~10-15 lines of boilerplate.

- [ ] **Step 3: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 4: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 5: Commit Phase 3**

```bash
git add src/components/shared/ src/components/settings/ src/components/chat/StreamingMarkdown.tsx src/components/chat/ChatTabBar.tsx src/components/chat/ResourcesOverlay.tsx
git commit -m "refactor: migrate 8 modal consumers to shared ModalPortal

Completes Phase 3 — ~100 LOC of duplicated escape/backdrop logic removed."
```

---

## Task 9: Extract ModelPanel Sub-Components

**Phase:** 4 — ModelPanel Decomposition
**Files:**
- Create: `src/components/settings/PresetCard.tsx`
- Create: `src/components/settings/ResourceBar.tsx`
- Create: `src/components/settings/CrashHistoryPanel.tsx`
- Create: `src/components/settings/ProviderGroup.tsx`
- Modify: `src/components/settings/ModelPanel.tsx`

- [ ] **Step 1: Create `PresetCard.tsx`**

Extract the `renderCard` closure from `ModelPanel.tsx` (lines 357-401) and the remote preset JSX (lines 679-710) into a shared component. Props:

```typescript
import { Tooltip } from "@mantine/core";
import type { ModelPreset, PresetTag } from "./modelPanelTypes.js";
import { extractTags, formatContext, extractSpeed, formatFileSize } from "./modelPanelTypes.js";
import { IconCheck } from "@tabler/icons-react";
import classes from "./ModelPanel.module.css";

// Copy TAG_META from ModelPanel.tsx
const TAG_META: Record<PresetTag, { cls: string; icon: React.ReactNode }> = { /* ... */ };

interface PresetCardProps {
  preset: ModelPreset;
  mode: "local" | "remote";
  isActive: boolean;
  isLoading: boolean;
  disabled: boolean;
  llamaStatus?: string;
  measuredSpeed?: number;
  onSelect: (presetId: string) => void;
}

export function PresetCard({ preset, mode, isActive, isLoading, disabled, llamaStatus, measuredSpeed, onSelect }: PresetCardProps) {
  const tags = extractTags(preset);
  const ctx = formatContext(preset.contextSize);
  // ... render logic extracted from renderCard + remote inline JSX
}
```

- [ ] **Step 2: Create `ResourceBar.tsx`**

Extract lines 427-521 from ModelPanel (the VRAM/RAM tracks and action buttons). Props:

```typescript
interface ResourceBarProps {
  resources: VramResources;
  llamaStatus: string;
  actionLoading: string | null;
  onAction: (action: "start" | "stop" | "restart") => void;
  onSpeedTest: () => void;
}
```

- [ ] **Step 3: Create `CrashHistoryPanel.tsx`**

Extract lines 547-590 from ModelPanel. Props:

```typescript
interface CrashHistoryPanelProps {
  crashHistory: CrashRecord[];
  llamaError: string | null;
}
```

- [ ] **Step 4: Create `ProviderGroup.tsx`**

Extract the remote provider rendering loop (lines 625-720) into a component. Props:

```typescript
interface ProviderGroupProps {
  provider: string;
  presets: ModelPreset[];
  status: ProviderStatus | undefined;
  usage: { spent: number; budget: number; inputTokens: number; outputTokens: number } | undefined;
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  activePresetId: string | null;
  swapping: boolean;
  onSwap: (presetId: string) => void;
}
```

- [ ] **Step 5: Simplify `ModelPanel.tsx`**

Replace the inline render logic with the new components. ModelPanel should be ~250 LOC after this — data fetching + layout composition.

- [ ] **Step 6: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 7: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 8: Commit Phase 4**

```bash
git add src/components/settings/PresetCard.tsx src/components/settings/ResourceBar.tsx src/components/settings/CrashHistoryPanel.tsx src/components/settings/ProviderGroup.tsx src/components/settings/ModelPanel.tsx
git commit -m "refactor: decompose ModelPanel into PresetCard, ResourceBar, CrashHistoryPanel, ProviderGroup

Completes Phase 4 — ModelPanel reduced from 736 LOC to ~250 LOC."
```

---

## Task 10: Add `fetchJson<T>` Helper

**Phase:** 5 — API Fetch Consolidation
**Files:**
- Modify: `src/services/api.ts`

- [ ] **Step 1: Add the typed helper**

Add to `src/services/api.ts` after the `apiFetch` function:

```typescript
/**
 * Typed JSON fetch — returns parsed T on success, null on HTTP error.
 * Handles auth (via apiFetch) and JSON parsing. Caller handles .catch()
 * and error logging where needed.
 */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const res = await apiFetch(url, init);
  if (!res.ok) return null;
  return res.json() as Promise<T>;
}
```

- [ ] **Step 2: Verify typecheck**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 3: Commit**

```bash
git add src/services/api.ts
git commit -m "refactor: add fetchJson<T> typed helper to api.ts"
```

---

## Task 11: Migrate High-Frequency `apiFetch` Consumers to `fetchJson`

**Phase:** 5 — API Fetch Consolidation
**Files:**
- Modify: ~15 files with repetitive `apiFetch` → `.ok` → `.json()` patterns

- [ ] **Step 1: Migrate incrementally, file by file**

For each file, replace patterns like:
```typescript
const res = await apiFetch("/api/some/endpoint");
if (res.ok) {
  const data = await res.json();
  setSomeState(data);
}
```
with:
```typescript
const data = await fetchJson<SomeType>("/api/some/endpoint");
if (data) setSomeState(data);
```

Priority files: `ExternalSourceSettings.tsx`, `KnowledgeView.tsx`, `downloadService.ts`, `screenshotService.ts`, `ModelPanel.tsx`.

Only migrate the simple "fetch, check ok, parse json" patterns. Leave complex patterns (where error status codes are checked, or response headers are read) using `apiFetch` directly.

- [ ] **Step 2: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 3: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 4: Commit Phase 5**

```bash
git add -A
git commit -m "refactor: migrate high-frequency fetch patterns to fetchJson<T>

Completes Phase 5 — ~40 call sites simplified with typed responses."
```

---

## Task 12: Extract SSE Callback Helpers

**Phase:** 6 — SSE Callback Cleanup
**Files:**
- Modify: `src/utils/streamCallbacks.ts`

- [ ] **Step 1: Extract `flushAndCleanup` function**

Add before `createStreamCallbacks`:

```typescript
/** Flush buffered content and clean up streaming state. Shared by onDone, onError, onAuthError. */
function flushAndCleanup(
  state: StreamState,
  conversationId: string,
  abortControllers: Map<string, AbortController>,
): void {
  if (state.rafId !== null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.contentDirty) {
    useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
    state.contentDirty = false;
  }
  if (state.thinkingDirty) {
    useConversationStore.getState().updateLastMessageThinking(conversationId, state.accumulatedThinking);
    state.thinkingDirty = false;
  }
  useUIStore.getState().setStreaming(conversationId, false);
  abortControllers.delete(conversationId);
}
```

(Adjust store imports to match whatever was done in Phase 2 — `useConversationStore` and `useUIStore`.)

- [ ] **Step 2: Extract `persistLastAssistantMessage` function**

```typescript
/** Persist the final assistant message to IndexedDB. Shared by onDone, onError. */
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

- [ ] **Step 3: Simplify `onDone`, `onError`, `onAuthError`**

Replace the duplicated cleanup logic in each with calls to the extracted functions. For example, `onDone` becomes:

```typescript
onDone: () => {
  flushAndCleanup(state, conversationId, abortControllers);

  // Extract source citations from web tool calls
  const store = useConversationStore.getState();
  const conv = store.conversations.get(conversationId);
  if (conv && conv.messages.length > 0) {
    const lastMsg = conv.messages[conv.messages.length - 1];
    const sources = extractSources(lastMsg.inlineToolCalls);
    if (sources.length > 0) {
      store.updateLastMessageSources(conversationId, sources);
    }
  }

  persistLastAssistantMessage(conversationId);
  useUIStore.getState().signalMessageComplete();
},
```

- [ ] **Step 4: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 5: Commit Phase 6**

```bash
git add src/utils/streamCallbacks.ts
git commit -m "refactor: extract flushAndCleanup and persistLastAssistantMessage from SSE callbacks

Completes Phase 6 — streamCallbacks.ts reduced from 211 to ~160 LOC."
```

---

## Task 13: Quality of Life — Shared API Types

**Phase:** 7 — Quality of Life
**Files:**
- Create: `src/types/api.ts`
- Modify: `src/components/chat/ResourcesOverlay.tsx`
- Modify: `src/components/settings/ExternalSourceSettings.tsx`

- [ ] **Step 1: Create `src/types/api.ts`**

Move the inline type definitions from `ResourcesOverlay.tsx` and `ExternalSourceSettings.tsx`:

```typescript
// src/types/api.ts

/** System resources — mirrors backend SystemResourcesPayload */

export interface ProcessInfo {
  name: string;
  value: number;
  unit: "KB" | "MiB";
}

export interface CpuInfo {
  usagePercent: number;
  loadAvg1: number;
  cores: number;
  tempC?: number;
}

export interface GpuInfo {
  name: string;
  vramUsedMB: number;
  vramTotalMB: number;
  utilPercent: number;
  tempC: number;
  topProcesses?: ProcessInfo[];
}

export interface DiskInfo {
  usedGB: number;
  totalGB: number;
  usedPercent: number;
}

export interface NetworkInfo {
  rxBytesTotal: number;
  txBytesTotal: number;
}

export interface MemoryInfo {
  usedBytes: number;
  totalBytes: number;
  usedPercent: number;
  topProcesses?: ProcessInfo[];
}

export interface HostMetrics {
  label: string;
  hostname?: string;
  error?: string;
  cpu?: CpuInfo;
  memory?: MemoryInfo;
  gpu?: GpuInfo;
  disk?: DiskInfo;
  network?: NetworkInfo;
}

/** MCP/CLI tool types */

export interface McpServerInfo {
  name: string;
  connected: boolean;
  tools: Array<{ name: string; description?: string }>;
}

export interface OcliProfile {
  name: string;
  apiBaseUrl: string;
  specUrl?: string;
  authType?: "bearer" | "basic";
}

export interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

export interface CliToolLayerStatus {
  ocli: { installed: boolean; profiles: OcliProfile[] };
  mcp2cli: { installed: boolean; sources: Mcp2cliSource[] };
}

/** Provider status */

export interface ProviderStatus {
  connected: boolean;
  error?: string;
  needsKey?: boolean;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}
```

- [ ] **Step 2: Update imports in consumer files**

Replace inline type definitions in `ResourcesOverlay.tsx` and `ExternalSourceSettings.tsx` with imports from `../../types/api.js`.

- [ ] **Step 3: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 4: Commit**

```bash
git add src/types/api.ts src/components/chat/ResourcesOverlay.tsx src/components/settings/ExternalSourceSettings.tsx
git commit -m "refactor: extract shared API response types to src/types/api.ts"
```

---

## Task 14: Quality of Life — ChatInput Banner Extraction

**Phase:** 7 — Quality of Life
**Files:**
- Create: `src/components/chat/ModelStatusBanner.tsx`
- Modify: `src/components/chat/ChatInput.tsx`

- [ ] **Step 1: Create `ModelStatusBanner.tsx`**

Extract the IIFE at `ChatInput.tsx:273-331` into its own component:

```typescript
import { Text } from "@mantine/core";
import classes from "./ChatInput.module.css";

interface ModelStatusBannerProps {
  llamaStatus: string;
  llamaError: string | null;
  presetIsRemote: boolean;
  presetLabel: string;
  bannerFlash: boolean;
  pickerOpen: boolean;
  isStarting: boolean;
  isStopping: boolean;
  onPickerToggle: () => void;
  actionButtons: React.ReactNode;
}

export function ModelStatusBanner({
  llamaStatus, llamaError, presetIsRemote, presetLabel,
  bannerFlash, pickerOpen, isStarting, isStopping,
  onPickerToggle, actionButtons,
}: ModelStatusBannerProps) {
  let statusText: string;
  if (presetIsRemote) statusText = presetLabel || "Remote model";
  else if (isStarting) statusText = presetLabel ? `${presetLabel} — starting` : "Starting model";
  else if (isStopping) statusText = presetLabel ? `${presetLabel} — stopping` : "Stopping model";
  else if (llamaStatus === "running") statusText = presetLabel || "Model ready";
  else if (llamaStatus === "error") statusText = `Model error${llamaError ? `: ${llamaError.length > 60 ? llamaError.slice(0, 60) + "..." : llamaError}` : ""}`;
  else statusText = presetLabel ? `${presetLabel} — stopped` : "No model loaded";

  return (
    <div className={`${classes.modelBanner} ${bannerFlash ? classes.modelBannerFlash : ""}`}>
      <button
        type="button"
        className={classes.modelBannerLabel}
        onClick={onPickerToggle}
      >
        <Text size="xs" c="dimmed" span>{statusText}</Text>
        {(isStarting || isStopping) && <span className={classes.loadingDots} />}
        <span className={classes.modelBannerChevron} data-open={pickerOpen || undefined}>
          {/* IconChevronDown — passed as child or imported */}
        </span>
      </button>
      <span className={classes.modelBannerActions}>
        {actionButtons}
      </span>
    </div>
  );
}
```

- [ ] **Step 2: Replace the IIFE in `ChatInput.tsx` with `<ModelStatusBanner />`**

- [ ] **Step 3: Verify typecheck passes**

Run: `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`

- [ ] **Step 4: Verify build succeeds**

Run: `cd /home/ishevchenko/bonobo-terminal && bun run build`

- [ ] **Step 5: Commit Phase 7**

```bash
git add src/types/api.ts src/components/chat/ModelStatusBanner.tsx src/components/chat/ChatInput.tsx src/components/chat/ResourcesOverlay.tsx src/components/settings/ExternalSourceSettings.tsx
git commit -m "refactor: extract ModelStatusBanner, shared API types

Completes Phase 7 — quality of life cleanups."
```

---

## Final Verification

After all tasks are complete:

- [ ] `cd /home/ishevchenko/bonobo-terminal && ./node_modules/.bin/tsc --noEmit -p src/tsconfig.json` — zero errors
- [ ] `bun run build` — production build succeeds
- [ ] Manual smoke test: load app, switch conversations, stream a response, open settings, switch model, open memory graph, approve a tool call, check downloads panel
- [ ] Check browser DevTools console for unhandled rejections
- [ ] Verify no `appStore` imports remain: `grep -r "appStore" src/ --include="*.ts" --include="*.tsx"`
- [ ] Verify no `ta:` window events remain (except `ta:auth-required`): `grep -r 'ta:' src/ --include="*.ts" --include="*.tsx" | grep -v 'ta:auth-required' | grep -v 'node_modules'`
