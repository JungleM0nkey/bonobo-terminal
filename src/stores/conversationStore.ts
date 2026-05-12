import { create } from "zustand";
import type { Conversation, ChatMessage, InlineToolCall, TokenStats, SourceCitation } from "../types/chat.js";
import { storageService } from "../services/storageService.js";
import { cleanupConversationLocal } from "../services/conversationCleanup.js";

export interface ConversationStore {
  activeConversationId: string | null;
  conversations: Map<string, Conversation>;
  /** Flips true once the Dexie hydration in `useConversations` resolves
   *  (regardless of whether any rows were found). Surfaces whether an empty
   *  `conversations` Map means "not loaded yet" versus "loaded, no rows".
   *  Consumers like `ProjectDetail`'s tombstone detection must gate on this
   *  to avoid flashing every linked conversation as deleted during boot. */
  conversationsLoaded: boolean;
  markConversationsLoaded: () => void;
  /** Flip back to `false` before a fresh hydration pass. Without this, a
   *  remount after `clearAllConversations` would observe `loaded=true` while
   *  the Map is repopulating — tombstone detection in ProjectDetail would
   *  briefly flag every linked conversation as deleted. */
  resetConversationsLoaded: () => void;
  setActiveConversation: (id: string | null) => void;
  addConversation: (conv: Conversation) => void;
  bulkAddConversations: (convs: Conversation[]) => void;
  removeConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  clearAllConversations: () => void;
  /** Reorder conversations by writing new sortOrder values. */
  reorderConversations: (orderedIds: string[]) => void;
  /** Set the project association for a conversation (use "none" for explicit skip). */
  setConversationProject: (id: string, projectId: string) => void;
  /** Toggle plan mode for a conversation. Persists to Dexie. */
  setPlanMode: (id: string, enabled: boolean) => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateLastMessage: (conversationId: string, content: string) => void;
  updateLastMessageThinking: (conversationId: string, thinking: string) => void;
  removeLastMessage: (conversationId: string) => void;
  addLastMessageToolCalls: (conversationId: string, toolCalls: InlineToolCall[]) => void;
  updateLastMessageToolResult: (conversationId: string, toolCallId: string, result: string, status: "done" | "error") => void;
  updateToolCallProgress: (conversationId: string, toolCallId: string, progress: string) => void;
  /** Live-streaming preview of an authored-content tool arg (write_file/exec_script/exec_tool_chain).
   *  `partial` is the full accumulated value so far. Cleared when the tool completes.
   *  Creates a "running" placeholder if the tool call hasn't been added yet —
   *  deltas arrive BEFORE the eventual tool_calls SSE event. */
  updateToolCallStreamingArg: (conversationId: string, toolCallId: string, name: string, argName: string, partial: string) => void;
  updateLastMessageTokenStats: (conversationId: string, stats: TokenStats) => void;
  updateLastMessageSources: (conversationId: string, sources: SourceCitation[]) => void;
  updateLastMessageTiming: (
    conversationId: string,
    timing: { generationMs: number; stepCount: number }
  ) => void;
}

/* ── Conversation mutation helpers (DRY) ───────────────────────────── */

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

export const useConversationStore = create<ConversationStore>()(
  (set) => ({
    activeConversationId: null,
    conversations: new Map(),
    conversationsLoaded: false,
    markConversationsLoaded: () => set({ conversationsLoaded: true }),
    resetConversationsLoaded: () => set({ conversationsLoaded: false }),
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
        for (const conv of convs) {
          next.set(conv.id, conv);
        }
        return { conversations: next };
      }),
    removeConversation: (id) =>
      set((state) => {
        // Fan out the per-conversation in-memory cleanup BEFORE we drop the
        // entry from the Map, so `abortStream` and friends see the live
        // conversation while they tear down their state.
        cleanupConversationLocal(id);
        const next = new Map(state.conversations);
        next.delete(id);
        return {
          conversations: next,
          activeConversationId:
            state.activeConversationId === id ? null : state.activeConversationId,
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
    clearAllConversations: () =>
      set({ conversations: new Map(), activeConversationId: null }),
    reorderConversations: (orderedIds) =>
      set((state) => {
        const next = new Map(state.conversations);
        for (let i = 0; i < orderedIds.length; i++) {
          const conv = next.get(orderedIds[i]);
          if (conv) next.set(orderedIds[i], { ...conv, sortOrder: i + 1 });
        }
        return { conversations: next };
      }),
    setConversationProject: (id, projectId) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const next = new Map(state.conversations);
        next.set(id, { ...conv, projectId });
        return { conversations: next };
      }),
    setPlanMode: (id, enabled) =>
      set((state) => {
        const conv = state.conversations.get(id);
        if (!conv) return state;
        const next = new Map(state.conversations);
        next.set(id, { ...conv, planMode: enabled });
        // Persist to Dexie — fire-and-forget
        void storageService.saveConversation({
          id: conv.id,
          title: conv.title,
          model: conv.model,
          cwd: conv.cwd,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          sortOrder: conv.sortOrder,
          projectId: conv.projectId,
          planMode: enabled,
        });
        return { conversations: next };
      }),
    addMessage: (conversationId, message) =>
      set((s) => updateConv(s, conversationId, (conv) => ({ messages: [...conv.messages, message] }))),
    updateLastMessage: (conversationId, content) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, content }))),
    updateLastMessageThinking: (conversationId, thinking) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, thinking }))),
    removeLastMessage: (conversationId) =>
      set((s) => updateConv(s, conversationId, (conv) =>
        conv.messages.length === 0 ? null : { messages: conv.messages.slice(0, -1) }
      )),
    addLastMessageToolCalls: (conversationId, toolCalls) =>
      set((s) => updateLastMsg(s, conversationId, (m) => {
        // Merge with any eager placeholders created by tool_call_delta events:
        // when a tool call already exists with the same id, replace it but
        // preserve its `streamingArgs` so the live preview survives until the
        // tool result arrives.
        const existing = m.inlineToolCalls ?? [];
        const merged = [...existing];
        for (const newCall of toolCalls) {
          const idx = merged.findIndex((tc) => tc.id === newCall.id);
          if (idx >= 0) {
            merged[idx] = { ...newCall, streamingArgs: existing[idx].streamingArgs };
          } else {
            merged.push(newCall);
          }
        }
        return { ...m, inlineToolCalls: merged };
      })),
    updateLastMessageToolResult: (conversationId, toolCallId, result, status) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({
        ...m,
        inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
          tc.id === toolCallId
            ? {
                ...tc,
                status,
                streamingArgs: undefined,
                ...(status === "error" ? { error: result } : { result }),
              }
            : tc
        ),
      }))),
    updateToolCallProgress: (conversationId, toolCallId, progress) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({
        ...m,
        inlineToolCalls: (m.inlineToolCalls ?? []).map((tc) =>
          tc.id === toolCallId ? { ...tc, progress } : tc
        ),
      }))),
    updateToolCallStreamingArg: (conversationId, toolCallId, name, argName, partial) =>
      set((s) => updateLastMsg(s, conversationId, (m) => {
        const calls = m.inlineToolCalls ?? [];
        const idx = calls.findIndex((tc) => tc.id === toolCallId);
        if (idx >= 0) {
          const next = [...calls];
          next[idx] = {
            ...next[idx],
            streamingArgs: { ...(next[idx].streamingArgs ?? {}), [argName]: partial },
          };
          return { ...m, inlineToolCalls: next };
        }
        // Eager placeholder so the live preview renders before tool_calls SSE.
        // addLastMessageToolCalls (later) merges by id and preserves streamingArgs.
        return {
          ...m,
          inlineToolCalls: [
            ...calls,
            {
              id: toolCallId,
              name,
              arguments: {},
              status: "running" as const,
              streamingArgs: { [argName]: partial },
            },
          ],
        };
      })),
    updateLastMessageTokenStats: (conversationId, stats) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, tokenStats: stats }))),
    updateLastMessageSources: (conversationId, sources) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, sources }))),
    updateLastMessageTiming: (conversationId, timing) =>
      set((s) =>
        updateLastMsg(s, conversationId, (m) => ({
          ...m,
          generationMs: timing.generationMs,
          stepCount: timing.stepCount,
        }))
      ),
  })
);
