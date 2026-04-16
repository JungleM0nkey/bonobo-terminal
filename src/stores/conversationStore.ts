import { create } from "zustand";
import type { Conversation, ChatMessage, InlineToolCall, TokenStats, SourceCitation } from "../types/chat.js";

export interface ConversationStore {
  activeConversationId: string | null;
  conversations: Map<string, Conversation>;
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
    updateLastMessageTokenStats: (conversationId, stats) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, tokenStats: stats }))),
    updateLastMessageSources: (conversationId, sources) =>
      set((s) => updateLastMsg(s, conversationId, (m) => ({ ...m, sources }))),
  })
);
