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
  username: string;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
}

interface ConversationSlice {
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

interface UISlice {
  sidebarOpen: boolean;
  settingsOpen: boolean;
  /** Tab to activate when settings drawer opens (consumed once). */
  settingsRequestedTab: string | null;
  streamingConversations: Set<string>;
  /** Global toast message shown in the chat window. */
  toastMessage: string | null;
  activeTools: string[];
  streamingTokens: number;
  streamingSpeed: number;
  contextUsed: number;
  contextMax: number;
  melmboxOnline: boolean | null; // null = unknown/not checked yet
  terminalHasNewOutput: boolean;
  resourcesOpen: boolean;
  recording: boolean;
  activeRightTab: string;
  /** Current llama-server status (from SSE stream). */
  llamaStatus: "stopped" | "starting" | "running" | "stopping" | "error";
  llamaError: string | null;
  /** Whether the active preset is a remote API (llama status doesn't matter). */
  presetIsRemote: boolean;
  /** Whether the active preset supports image/vision input. */
  presetSupportsVision: boolean;
  /** Active preset's provider name and per-token pricing (for cost tracking). */
  presetProvider: string | null;
  presetPricing: { inputPerMillion: number; outputPerMillion: number } | null;
  /** Remote API quota (set by ModelPanel when synthetic status is fetched). */
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  /** Whether usePresetSync has successfully fetched and applied server state. */
  presetSynced: boolean;
  setPresetSynced: (synced: boolean) => void;
  /** SVG string for the diagram currently open in the right panel. */
  diagramPanelSvg: string | null;
  openDiagramPanel: (svg: string) => void;
  closeDiagramPanel: () => void;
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
  clearDownloads: () => void;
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

/* ── Conversation mutation helpers (DRY) ───────────────────────────── */

function updateConv(
  state: AppStore,
  conversationId: string,
  updater: (conv: Conversation) => { messages: ChatMessage[] } | null,
): Partial<AppStore> | typeof state {
  const conv = state.conversations.get(conversationId);
  if (!conv) return state;
  const result = updater(conv);
  if (!result) return state;
  const next = new Map(state.conversations);
  next.set(conversationId, { ...conv, ...result, updatedAt: Date.now() });
  return { conversations: next };
}

function updateLastMsg(
  state: AppStore,
  conversationId: string,
  updater: (msg: ChatMessage) => ChatMessage,
): Partial<AppStore> | typeof state {
  return updateConv(state, conversationId, (conv) => {
    if (conv.messages.length === 0) return null;
    const messages = [...conv.messages];
    messages[messages.length - 1] = updater(messages[messages.length - 1]);
    return { messages };
  });
}

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      // Settings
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

      // UI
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
      setPresetSynced: (synced) => set({ presetSynced: synced }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
      openSettingsTab: (tab) => set({ settingsOpen: true, settingsRequestedTab: tab }),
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
          model: meta.modelId,
          presetLabel: meta.label,
          ...(meta.contextSize ? { contextMax: meta.contextSize } : {}),
        }),
      setSyntheticQuota: (quota) => set({ syntheticQuota: quota }),
      setRecording: (active) => set({ recording: active }),
      showToast: (message) => set({ toastMessage: message }),
      clearToast: () => set({ toastMessage: null }),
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
      diagramPanelSvg: null,
      openDiagramPanel: (svg) => set({ diagramPanelSvg: svg, activeRightTab: "diagram" }),
      closeDiagramPanel: () => set((s) => ({
        diagramPanelSvg: null,
        activeRightTab: s.activeRightTab === "diagram" ? "terminal" : s.activeRightTab,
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
      clearDownloads: () => set({ downloads: new Map() }),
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
