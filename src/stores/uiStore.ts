import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ScreenshotEntry } from "@bonobo/ui";

export type SettingsTab =
  | "local"
  | "remote"
  | "toolbox"
  | "network"
  | "hosts"
  | "capabilities"
  | "agents"
  | "kb"
  | "diagnostics"
  | "general"
  | "about";

const SETTINGS_TAB_VALUES: readonly SettingsTab[] = [
  "local",
  "remote",
  "toolbox",
  "network",
  "hosts",
  "capabilities",
  "agents",
  "kb",
  "diagnostics",
  "general",
  "about",
];

export function isSettingsTab(value: unknown): value is SettingsTab {
  return typeof value === "string" && (SETTINGS_TAB_VALUES as readonly string[]).includes(value);
}

export interface UIStore {
  sidebarOpen: boolean;
  settingsOpen: boolean;
  /** When true, the AppLayout collapses the left ChatPanel so the right
   *  panel claims full app width. Driven by the 3D Memory Graph's expand
   *  toggle today; lives in uiStore so any view that wants to maximize
   *  itself can reuse it without prop-drilling through AppLayout. */
  chatPanelCollapsed: boolean;
  /** True while the user-avatar / display-name picker modal is open. */
  userAvatarPickerOpen: boolean;
  /** Tab to activate when settings drawer opens (consumed once). */
  settingsRequestedTab: string | null;
  /** Persisted last-selected settings tab (restored across app restarts). */
  lastSettingsTab: SettingsTab;
  streamingConversations: Set<string>;
  /** Stream-warning state per conversation. Populated by `stream_warning`
   *  SSE events (server-side) and the client-side transport watchdog
   *  (Phase B1, 2026-05-13). `tier` is the most recent escalation; the
   *  `transport` flag is true for client-side stalls (no SSE events at
   *  all) so the UI can word the message differently. */
  streamWarnByConv: Map<
    string,
    { tier: "soft" | "hard"; silentMs: number; transport: boolean }
  >;
  /** Global toast message shown in the chat window. */
  toastMessage: string | null;
  activeTools: string[];
  streamingTokens: number;
  streamingSpeed: number;
  contextUsed: number;
  contextMax: number;
  terminalHasNewOutput: boolean;
  resourcesOpen: boolean;
  recording: boolean;
  recordingStartTime: number | null;
  /** True when the /capture overlay is open. The overlay is the single
   *  entry point for both screenshot and screen-recording flows. */
  captureOverlayOpen: boolean;
  activeRightTab: string;
  /** Current llama-server status (from SSE stream). */
  llamaStatus: "stopped" | "starting" | "running" | "stopping" | "error";
  llamaError: string | null;
  /** llama-server port from `/api/llama/config`. `null` until the first fetch
   *  succeeds. Used by the profiles footer to render `:8080` next to status. */
  llamaPort: number | null;
  /** Whether the active preset is a remote API (llama status doesn't matter). */
  presetIsRemote: boolean;
  /** Whether the active preset supports image/vision input. */
  presetSupportsVision: boolean;
  /** Active preset's provider name and per-token pricing (for cost tracking). */
  presetProvider: string | null;
  presetPricing: { inputPerMillion: number; outputPerMillion: number } | null;
  /** HF org/user that owns the active preset's avatar (e.g. "Qwen", "deepseek-ai"). */
  presetAvatarAuthor: string | null;
  /** Active preset's resolved local model file path. Used to map back to an HF
   *  repoId via the installed list (for the chat-name → ModelDetailWindow link).
   *  Empty string for remote/API presets — they have no on-disk file. */
  presetModelPath: string | null;
  /** Remote API quota (set by ModelPanel when synthetic status is fetched). */
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  /** Whether usePresetSync has successfully fetched and applied server state. */
  presetSynced: boolean;
  /** SVG string for the diagram currently open in the right panel. */
  diagramPanelSvg: string | null;
  /** Content currently open in the floating code/preview window (null = closed). */
  htmlPreviewContent: { content: string; language: string; sourceId?: string; filename?: string } | null;
  /** Project script currently open in the global editor window (null = closed).
   *  `mode` defaults to `"edit"`; `"live-write"` paints the editor read-only and
   *  streams `liveWriteStore` content under the matching `toolCallId`. */
  projectEditorTarget:
    | {
        projectId: string;
        scriptId: string;
        mode?: "edit" | "live-write";
        toolCallId?: string;
      }
    | null;
  /** Pushed by ProjectCodeEditor whenever the buffer differs from disk; used
   *  by the live-write trigger to decide whether to prompt before preempting. */
  editorDirty: { scriptId: string } | null;
  /** When set, a "model is writing to this file" confirmation modal is mounted.
   *  Consuming the request either calls `openProjectEditor` (confirm) or clears
   *  state (dismiss) — see LiveWritePreemptModal. */
  liveWritePreemptRequest: { projectId: string; scriptId: string; toolCallId: string } | null;
  /** Floating chat windows keyed by conversation ID. Value = initial position. */
  floatingChatWindows: Map<string, { left: number; top: number }>;
  /** Screenshot currently open in the floating viewer (null = closed). */
  screenshotViewerEntry: ScreenshotEntry | null;
  /** Ghost tab shown in the tab bar while a floating window is being dragged over it. */
  dockGhost: { convId: string; insertIndex: number } | null;
  /** Callback to send text to the active terminal PTY. Set by useTerminal. */
  sendToTerminal: ((data: string) => void) | null;
  /**
   * Run a single command as a structured OSC 633 tool block in the terminal.
   * Preferred over `sendToTerminal` for chat code-block "Run in terminal" so
   * the run becomes a tracked block (with exit code, copy actions, etc.).
   */
  runInTerminal: ((cmd: string) => void) | null;
  /** Signal counters — replace ta:* custom window events. Consumers useEffect on value. */
  memorySavedSeq: number;
  messageCompleteSeq: number;
  presetChangedSeq: number;
  knowledgeUpdatedSeq: number;
  llamaOnlineSeq: number;
  scrollToMessageIndex: number | null;
  projectsUpdatedSeq: number;
  scrollToBottomSeq: number;
  /** Skills tab badge count — newly-discovered skills since last visit. */
  skillNewCount: number;
  /**
   * Transient signal: when set, the Downloads tab should scroll the matching
   * row into view and play a one-shot highlight pulse. Consumers clear via
   * clearHighlightDownload after the animation duration.
   */
  highlightDownloadId: string | null;
  /**
   * Transient signal: when set, the Screenshots tab should scroll the
   * matching entry into view and play a one-shot highlight pulse.
   * Cleared via clearHighlightScreenshot after the animation duration.
   * Mirrors `highlightDownloadId` for the /dump → Downloads flow.
   */
  highlightScreenshotId: string | null;
  /** Counter bumped whenever a new screenshot is taken — consumed by
   *  useScreenshots to trigger an immediate refresh even when the user
   *  is already on the Screenshots tab (the tab's activeTab-change
   *  refresh wouldn't fire in that case). */
  screenshotsRefreshSeq: number;
  /**
   * Transient signal: when non-null, ModelsPage should switch to the Remote
   * tab and RemoteTab should pre-filter to this provider + scroll its section
   * into view. Consumed by clearModelsRemoteFocus once applied. Set by
   * openModelsRemoteForProvider (e.g. from the Settings drawer "Configure"
   * affordance on a no-key provider).
   */
  modelsRemoteFocusProvider: string | null;
  /**
   * Bumped by `focusModelsInstalledTab()`. ModelsPage `useEffect`s on this
   * counter to switch its sub-tab to "installed" — the seq pattern (vs a
   * one-shot consumed flag) lets a 2nd install re-snap the tab even if the
   * user manually navigated elsewhere between installs.
   */
  modelsInstalledFocusSeq: number;
  /**
   * Per-tab pixel width of the Models page filter sidebar. Each tab
   * (Browse / Installed / Remote) tracks its own number so a user who
   * pulls the column wide on Remote (where catalogs have long names) can
   * keep it narrow on Browse. `null` = use the CSS default (220px).
   * Persisted across reloads via `partialize`; the user drags a thin
   * ew-resize strip on the right border to change it.
   */
  modelsFilterSidebarWidth: {
    browse: number | null;
    installed: number | null;
    remote: number | null;
  };

  // Actions
  setPresetSynced: (synced: boolean) => void;
  toggleSidebar: () => void;
  setChatPanelCollapsed: (collapsed: boolean) => void;
  toggleChatPanelCollapsed: () => void;
  toggleSettings: () => void;
  openUserAvatarPicker: () => void;
  closeUserAvatarPicker: () => void;
  openSettingsTab: (tab: string) => void;
  setLastSettingsTab: (tab: SettingsTab) => void;
  toggleResources: () => void;
  setStreaming: (conversationId: string, streaming: boolean) => void;
  /** Record a stream-warning escalation for the given conversation. */
  setStreamWarn: (
    conversationId: string,
    warn: { tier: "soft" | "hard"; silentMs: number; transport: boolean },
  ) => void;
  /** Clear stream-warning state — called when the stream finishes. */
  clearStreamWarn: (conversationId: string) => void;
  setActiveTools: (tools: string[]) => void;
  setStreamingStats: (stats: { tokens?: number; speed?: number; contextUsed?: number; contextMax?: number }) => void;
  setTerminalHasNewOutput: (has: boolean) => void;
  setActiveRightTab: (tab: string) => void;
  setLlamaStatus: (status: "stopped" | "starting" | "running" | "stopping" | "error", error?: string | null) => void;
  setLlamaPort: (port: number | null) => void;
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
    avatarAuthor: string | null;
    modelPath: string | null;
  }) => void;
  setSyntheticQuota: (quota: { limit: number; requests: number; renewsAt: string } | null) => void;
  setRecording: (active: boolean) => void;
  setRecordingStartTime: (time: number | null) => void;
  openCaptureOverlay: () => void;
  closeCaptureOverlay: () => void;
  showToast: (message: string) => void;
  clearToast: () => void;
  openDiagramPanel: (svg: string) => void;
  closeDiagramPanel: () => void;
  openHtmlPreview: (content: string, language?: string, sourceId?: string, filename?: string) => void;
  closeHtmlPreview: () => void;
  openProjectEditor: (
    projectId: string,
    scriptId: string,
    opts?: { mode?: "edit" | "live-write"; toolCallId?: string },
  ) => void;
  closeProjectEditor: () => void;
  setEditorDirty: (dirty: { scriptId: string } | null) => void;
  setLiveWritePreemptRequest: (
    req: { projectId: string; scriptId: string; toolCallId: string } | null,
  ) => void;
  openFloatingChat: (convId: string, pos: { left: number; top: number }) => void;
  closeFloatingChat: (convId: string) => void;
  openScreenshotViewer: (entry: ScreenshotEntry) => void;
  closeScreenshotViewer: () => void;
  setDockGhost: (ghost: { convId: string; insertIndex: number } | null) => void;
  signalMemorySaved: () => void;
  signalMessageComplete: () => void;
  signalPresetChanged: () => void;
  signalKnowledgeUpdated: () => void;
  signalLlamaOnline: () => void;
  scrollToMessage: (index: number) => void;
  clearScrollToMessage: () => void;
  signalProjectsUpdated: () => void;
  signalScrollToBottom: () => void;
  setSendToTerminal: (fn: ((data: string) => void) | null) => void;
  setRunInTerminal: (fn: ((cmd: string) => void) | null) => void;
  setSkillNewCount: (n: number) => void;
  highlightDownload: (id: string) => void;
  clearHighlightDownload: () => void;
  highlightScreenshot: (id: string) => void;
  clearHighlightScreenshot: () => void;
  signalScreenshotsRefresh: () => void;
  /** Close the Settings drawer, switch the right panel to Models > Remote,
   *  and stash the provider id so RemoteTab can scroll/focus it. */
  openModelsRemoteForProvider: (providerId: string) => void;
  clearModelsRemoteFocus: () => void;
  /** Switch the right panel to Models and nudge ModelsPage to its Installed
   *  sub-tab. Called when an install pipeline run enters its `downloading`
   *  phase so the user sees `InstallProgressCard` pop in. */
  focusModelsInstalledTab: () => void;
  setModelsFilterSidebarWidth: (
    tab: "browse" | "installed" | "remote",
    px: number,
  ) => void;
}

export const useUIStore = create<UIStore>()(
  persist(
    (set) => ({
    sidebarOpen: false,
    chatPanelCollapsed: false,
    settingsOpen: false,
    userAvatarPickerOpen: false,
    settingsRequestedTab: null,
    lastSettingsTab: "local",
    toastMessage: null,
    streamingConversations: new Set<string>(),
    streamWarnByConv: new Map(),
    activeTools: [],
    streamingTokens: 0,
    streamingSpeed: 0,
    contextUsed: 0,
    contextMax: 0,
    terminalHasNewOutput: false,
    resourcesOpen: false,
    recording: false,
    recordingStartTime: null,
    captureOverlayOpen: false,
    activeRightTab: "terminal",
    llamaStatus: "stopped",
    llamaError: null,
    llamaPort: null,
    presetIsRemote: false,
    presetSupportsVision: false,
    presetProvider: null,
    presetPricing: null,
    presetAvatarAuthor: null,
    presetModelPath: null,
    syntheticQuota: null,
    presetSynced: false,
    diagramPanelSvg: null,
    htmlPreviewContent: null,
    projectEditorTarget: null,
    editorDirty: null,
    liveWritePreemptRequest: null,
    floatingChatWindows: new Map(),
    screenshotViewerEntry: null,
    dockGhost: null,
    sendToTerminal: null,
    runInTerminal: null,
    memorySavedSeq: 0,
    messageCompleteSeq: 0,
    presetChangedSeq: 0,
    knowledgeUpdatedSeq: 0,
    llamaOnlineSeq: 0,
    scrollToMessageIndex: null,
    projectsUpdatedSeq: 0,
    scrollToBottomSeq: 0,
    skillNewCount: 0,
    highlightDownloadId: null,
    highlightScreenshotId: null,
    screenshotsRefreshSeq: 0,
    modelsRemoteFocusProvider: null,
    modelsInstalledFocusSeq: 0,
    modelsFilterSidebarWidth: {
      browse: null,
      installed: null,
      remote: null,
    },

    setPresetSynced: (synced) => set({ presetSynced: synced }),
    toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
    setChatPanelCollapsed: (collapsed) => set({ chatPanelCollapsed: collapsed }),
    toggleChatPanelCollapsed: () =>
      set((s) => ({ chatPanelCollapsed: !s.chatPanelCollapsed })),
    toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
    openUserAvatarPicker: () => set({ userAvatarPickerOpen: true }),
    closeUserAvatarPicker: () => set({ userAvatarPickerOpen: false }),
    openSettingsTab: (tab) => set({ settingsOpen: true, settingsRequestedTab: tab }),
    setLastSettingsTab: (tab) => set({ lastSettingsTab: tab }),
    toggleResources: () => set((s) => ({ resourcesOpen: !s.resourcesOpen })),
    setStreaming: (conversationId, streaming) =>
      set((s) => {
        const next = new Set(s.streamingConversations);
        if (streaming) {
          next.add(conversationId);
        } else {
          next.delete(conversationId);
        }
        // setStreaming(false) clears any warn state — the stream is done.
        if (!streaming && s.streamWarnByConv.has(conversationId)) {
          const warns = new Map(s.streamWarnByConv);
          warns.delete(conversationId);
          return { streamingConversations: next, streamWarnByConv: warns };
        }
        return { streamingConversations: next };
      }),
    setStreamWarn: (conversationId, warn) =>
      set((s) => {
        const next = new Map(s.streamWarnByConv);
        next.set(conversationId, warn);
        return { streamWarnByConv: next };
      }),
    clearStreamWarn: (conversationId) =>
      set((s) => {
        if (!s.streamWarnByConv.has(conversationId)) return {};
        const next = new Map(s.streamWarnByConv);
        next.delete(conversationId);
        return { streamWarnByConv: next };
      }),
    setActiveTools: (tools) => set({ activeTools: tools }),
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
    setLlamaPort: (port) => set({ llamaPort: port }),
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
        presetAvatarAuthor: meta.avatarAuthor,
        presetModelPath: meta.modelPath,
        ...(meta.contextSize ? { contextMax: meta.contextSize } : {}),
      }),
    setSyntheticQuota: (quota) => set({ syntheticQuota: quota }),
    setRecording: (active) => set({ recording: active }),
    setRecordingStartTime: (time) => set({ recordingStartTime: time }),
    openCaptureOverlay: () => set({ captureOverlayOpen: true }),
    closeCaptureOverlay: () => set({ captureOverlayOpen: false }),
    showToast: (message) => set({ toastMessage: message }),
    clearToast: () => set({ toastMessage: null }),
    openDiagramPanel: (svg) => set({ diagramPanelSvg: svg, activeRightTab: "diagram" }),
    closeDiagramPanel: () => set((s) => ({
      diagramPanelSvg: null,
      activeRightTab: s.activeRightTab === "diagram" ? "terminal" : s.activeRightTab,
    })),
    openHtmlPreview: (content, language = "html", sourceId, filename) => set({ htmlPreviewContent: { content, language, sourceId, filename } }),
    closeHtmlPreview: () => set({ htmlPreviewContent: null }),
    openProjectEditor: (projectId, scriptId, opts) =>
      set({
        projectEditorTarget: {
          projectId,
          scriptId,
          mode: opts?.mode,
          toolCallId: opts?.toolCallId,
        },
      }),
    closeProjectEditor: () => set({ projectEditorTarget: null, editorDirty: null }),
    setEditorDirty: (dirty) => set({ editorDirty: dirty }),
    setLiveWritePreemptRequest: (req) => set({ liveWritePreemptRequest: req }),
    openFloatingChat: (convId, pos) =>
      set((s) => {
        const next = new Map(s.floatingChatWindows);
        next.set(convId, pos);
        return { floatingChatWindows: next };
      }),
    closeFloatingChat: (convId) =>
      set((s) => {
        if (!s.floatingChatWindows.has(convId)) return s;
        const next = new Map(s.floatingChatWindows);
        next.delete(convId);
        return { floatingChatWindows: next };
      }),
    openScreenshotViewer: (entry) => set({ screenshotViewerEntry: entry }),
    closeScreenshotViewer: () => set({ screenshotViewerEntry: null }),
    setDockGhost: (ghost) => set({ dockGhost: ghost }),
    signalMemorySaved: () => set((s) => ({ memorySavedSeq: s.memorySavedSeq + 1 })),
    signalMessageComplete: () => set((s) => ({ messageCompleteSeq: s.messageCompleteSeq + 1 })),
    signalPresetChanged: () => set((s) => ({ presetChangedSeq: s.presetChangedSeq + 1 })),
    signalKnowledgeUpdated: () => set((s) => ({ knowledgeUpdatedSeq: s.knowledgeUpdatedSeq + 1 })),
    signalLlamaOnline: () => set((s) => ({ llamaOnlineSeq: s.llamaOnlineSeq + 1 })),
    scrollToMessage: (index) => set({ scrollToMessageIndex: index }),
    clearScrollToMessage: () => set({ scrollToMessageIndex: null }),
    setSendToTerminal: (fn) => set({ sendToTerminal: fn }),
    setRunInTerminal: (fn) => set({ runInTerminal: fn }),
    signalProjectsUpdated: () => set((s) => ({ projectsUpdatedSeq: s.projectsUpdatedSeq + 1 })),
    signalScrollToBottom: () => set((s) => ({ scrollToBottomSeq: s.scrollToBottomSeq + 1 })),
    setSkillNewCount: (n) => set({ skillNewCount: n }),
    highlightDownload: (id) => set({ highlightDownloadId: id }),
    clearHighlightDownload: () => set({ highlightDownloadId: null }),
    highlightScreenshot: (id) => set({ highlightScreenshotId: id }),
    clearHighlightScreenshot: () => set({ highlightScreenshotId: null }),
    signalScreenshotsRefresh: () => set((s) => ({ screenshotsRefreshSeq: s.screenshotsRefreshSeq + 1 })),
    openModelsRemoteForProvider: (providerId) =>
      set({
        settingsOpen: false,
        activeRightTab: "models",
        modelsRemoteFocusProvider: providerId,
      }),
    clearModelsRemoteFocus: () => set({ modelsRemoteFocusProvider: null }),
    focusModelsInstalledTab: () =>
      set((s) => ({
        activeRightTab: "models",
        modelsInstalledFocusSeq: s.modelsInstalledFocusSeq + 1,
      })),
    setModelsFilterSidebarWidth: (tab, px) =>
      set((s) => ({
        modelsFilterSidebarWidth: {
          ...s.modelsFilterSidebarWidth,
          [tab]: px,
        },
      })),
  }),
    {
      name: "bonobo.ui.v1",
      partialize: (state) => ({
        lastSettingsTab: state.lastSettingsTab,
        activeRightTab: state.activeRightTab,
        modelsFilterSidebarWidth: state.modelsFilterSidebarWidth,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        if (!isSettingsTab(state.lastSettingsTab)) {
          state.lastSettingsTab = "local";
        }
        // Reject empty/non-string persisted values; the hidden-tab fallback
        // useEffect in RightPanel handles the case where the rehydrated tab
        // is currently hidden.
        if (typeof state.activeRightTab !== "string" || !state.activeRightTab) {
          state.activeRightTab = "terminal";
        }
        // Re-hydrating a partial / corrupt width object would crash the
        // consumer reads later; coerce missing fields back to null
        // (= "use CSS default") and ignore out-of-range numbers.
        const coerceWidth = (v: unknown): number | null => {
          if (typeof v !== "number" || !Number.isFinite(v)) return null;
          if (v < 160 || v > 600) return null;
          return Math.round(v);
        };
        const w = state.modelsFilterSidebarWidth as unknown;
        if (!w || typeof w !== "object") {
          state.modelsFilterSidebarWidth = {
            browse: null,
            installed: null,
            remote: null,
          };
        } else {
          const obj = w as Record<string, unknown>;
          state.modelsFilterSidebarWidth = {
            browse: coerceWidth(obj.browse),
            installed: coerceWidth(obj.installed),
            remote: coerceWidth(obj.remote),
          };
        }
      },
    },
  )
);
