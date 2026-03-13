import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Conversation, ChatMessage, InlineToolCall, TokenStats, SourceCitation } from "../types/chat";
import type { ToolCall, ToolResult } from "../types/tools";
import type { DownloadItem } from "../types/downloads";
import { setAuthToken as setStoredToken } from "../services/api";

interface SettingsSlice {
  model: string;
  presetLabel: string;
  authToken: string;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
}

interface ConversationSlice {
  activeConversationId: string | null;
  conversations: Map<string, Conversation>;
  setActiveConversation: (id: string | null) => void;
  addConversation: (conv: Conversation) => void;
  bulkAddConversations: (convs: Conversation[]) => void;
  removeConversation: (id: string) => void;
  clearAllConversations: () => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateLastMessage: (conversationId: string, content: string) => void;
  updateLastMessageThinking: (conversationId: string, thinking: string) => void;
  removeLastMessage: (conversationId: string) => void;
  addLastMessageToolCalls: (conversationId: string, toolCalls: InlineToolCall[]) => void;
  updateLastMessageToolResult: (conversationId: string, toolCallId: string, result: string, status: "done" | "error") => void;
  updateLastMessageTokenStats: (conversationId: string, stats: TokenStats) => void;
  updateLastMessageSources: (conversationId: string, sources: SourceCitation[]) => void;
}

interface UISlice {
  sidebarOpen: boolean;
  settingsOpen: boolean;
  streamingConversations: Set<string>;
  activeTools: string[];
  streamingTokens: number;
  streamingSpeed: number;
  contextUsed: number;
  contextMax: number;
  melmboxOnline: boolean | null; // null = unknown/not checked yet
  terminalHasNewOutput: boolean;
  resourcesOpen: boolean;
  activeRightTab: string;
  toggleSidebar: () => void;
  toggleSettings: () => void;
  toggleResources: () => void;
  setStreaming: (conversationId: string, streaming: boolean) => void;
  setActiveTools: (tools: string[]) => void;
  setStreamingStats: (stats: { tokens?: number; speed?: number; contextUsed?: number; contextMax?: number }) => void;
  setMelmboxOnline: (online: boolean | null) => void;
  setTerminalHasNewOutput: (has: boolean) => void;
  setActiveRightTab: (tab: string) => void;
}

interface PendingToolCall {
  toolCall: ToolCall;
  resolve: (approved: boolean) => void;
}

interface PendingSudoRequest {
  requestId: string;
  command: string;
  resolve: (password: string | null) => void;
}

interface DownloadSlice {
  downloads: Map<string, DownloadItem>;
  addDownload: (item: DownloadItem) => void;
  updateDownload: (id: string, update: Partial<DownloadItem>) => void;
  removeDownload: (id: string) => void;
}

interface ToolSlice {
  pendingApprovals: Map<string, PendingToolCall>;
  toolResults: ToolResult[];
  sudoPrompt: PendingSudoRequest | null;
  addPendingApproval: (toolCall: ToolCall, resolve: (approved: boolean) => void) => void;
  removePendingApproval: (toolCallId: string) => void;
  addToolResult: (result: ToolResult) => void;
  clearToolResults: () => void;
  setSudoPrompt: (prompt: PendingSudoRequest | null) => void;
}

export type AppStore = SettingsSlice & ConversationSlice & UISlice & ToolSlice & DownloadSlice;

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      // Settings
      model: "",
      presetLabel: "",
      authToken: "",
      setModel: (model, label?) => set({ model, presetLabel: label ?? model }),
      setAuthToken: (token) => {
        setStoredToken(token);
        set({ authToken: token });
      },

      // Conversations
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
      clearAllConversations: () =>
        set({ conversations: new Map(), activeConversationId: null }),
      addMessage: (conversationId, message) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv) return state;
          const next = new Map(state.conversations);
          next.set(conversationId, {
            ...conv,
            messages: [...conv.messages, message],
            updatedAt: Date.now(),
          });
          return { conversations: next };
        }),
      updateLastMessage: (conversationId, content) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          messages[messages.length - 1] = { ...last, content };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),
      updateLastMessageThinking: (conversationId, thinking) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          messages[messages.length - 1] = { ...last, thinking };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),
      removeLastMessage: (conversationId) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = conv.messages.slice(0, -1);
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),
      addLastMessageToolCalls: (conversationId, toolCalls) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          messages[messages.length - 1] = {
            ...last,
            inlineToolCalls: [...(last.inlineToolCalls ?? []), ...toolCalls],
          };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),
      updateLastMessageToolResult: (conversationId, toolCallId, result, status) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          const inlineToolCalls = (last.inlineToolCalls ?? []).map((tc) =>
            tc.id === toolCallId
              ? { ...tc, status, ...(status === "error" ? { error: result } : { result }) }
              : tc
          );
          messages[messages.length - 1] = { ...last, inlineToolCalls };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),

      updateLastMessageTokenStats: (conversationId, stats) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          messages[messages.length - 1] = { ...last, tokenStats: stats };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),

      updateLastMessageSources: (conversationId, sources) =>
        set((state) => {
          const conv = state.conversations.get(conversationId);
          if (!conv || conv.messages.length === 0) return state;
          const messages = [...conv.messages];
          const last = messages[messages.length - 1];
          messages[messages.length - 1] = { ...last, sources };
          const next = new Map(state.conversations);
          next.set(conversationId, { ...conv, messages, updatedAt: Date.now() });
          return { conversations: next };
        }),

      // UI
      sidebarOpen: false,
      settingsOpen: false,
      streamingConversations: new Set<string>(),
      activeTools: [],
      streamingTokens: 0,
      streamingSpeed: 0,
      contextUsed: 0,
      contextMax: 131072,
      melmboxOnline: null,
      terminalHasNewOutput: false,
      resourcesOpen: false,
      activeRightTab: "terminal",
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
      toggleResources: () => set((s) => ({ resourcesOpen: !s.resourcesOpen })),
      setStreaming: (conversationId, streaming) =>
        set((s) => {
          const next = new Set(s.streamingConversations);
          if (streaming) {
            next.add(conversationId);
          } else {
            next.delete(conversationId);
          }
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

      // Tool approvals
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

      // Downloads (ephemeral — not persisted)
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
    }),
    {
      name: "bonobo-terminal-settings",
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
      }),
      onRehydrateStorage: () => (state) => {
        // Sync persisted auth token to the key api.ts reads
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
