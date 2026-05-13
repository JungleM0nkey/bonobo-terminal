import { create } from "zustand";
import { persist } from "zustand/middleware";
import { setAuthToken as setStoredToken } from "../services/api.js";

export interface SettingsStore {
  model: string;
  presetLabel: string;
  authToken: string;
  username: string;
  /** ID of the chosen user avatar from the curated set in
   *  components/shared/userAvatars/userAvatars.tsx. */
  userAvatarId: string;
  /** Right-panel tab keys that the user has hidden. */
  hiddenTabs: string[];
  /** Persisted right-panel tab order (drag-to-reorder). Empty = canonical
   *  order from `RIGHT_TABS`. New tabs append after the persisted set. */
  rightTabOrder: string[];
  /** Persisted order of inactive local preset cards in the Providers tab.
   *  Empty = backend order. New presets append after the persisted set. */
  localPresetOrder: string[];
  /** Persisted order of remote provider sections in the Providers tab.
   *  Empty = backend order. New providers append after the persisted set.
   *  @deprecated Providers are no longer drag-reorderable in v6+; kept for
   *  state migration safety. Remove in a follow-up. */
  remoteProviderOrder: string[];
  /** Persisted order of model cards within each remote provider section in
   *  the Providers tab. Map of provider displayName → ordered preset ids.
   *  Empty entry = backend order; new presets append after the persisted set. */
  remoteModelOrder: Record<string, string[]>;
  /** Global word-wrap preference for code blocks (per-block override via toolbar). */
  codeWordWrap: boolean;
  /** Terminal theme ID. */
  terminalTheme: string;
  /** Terminal font size in px. */
  terminalFontSize: number;
  /** Default plan mode for new conversations. */
  defaultPlanMode: boolean;
  setDefaultPlanMode: (enabled: boolean) => void;
  /** Default per-turn tool-rounds budget. Sent as `maxRounds` on each chat
   *  request (Phase B of the multi-step finish-rate roadmap). Server clamps
   *  against `BONOBO_MAX_ROUNDS_CEILING` (default 30). */
  defaultMaxRounds: number;
  setDefaultMaxRounds: (rounds: number) => void;
  /** Flash tab title + favicon when an assistant response finishes while
   *  the window is unfocused. */
  notifyOnResponse: boolean;
  setNotifyOnResponse: (enabled: boolean) => void;
  /** Suppress the "model is writing to this file" confirmation when the live-write
   *  trigger would discard unsaved edits on the same script. */
  dismissLiveWritePreemptWarning: boolean;
  setDismissLiveWritePreemptWarning: (dismissed: boolean) => void;
  /** Screenshot quality preset surfaced in the /capture overlay.
   *  - `fast`     → snapDOM scale 1, no font embed (lowest latency)
   *  - `balanced` → snapDOM scale 1, embed fonts (default)
   *  - `best`     → snapDOM scale max(2, devicePixelRatio), embed fonts,
   *                 max JPEG quality (DPR-aware so HiDPI displays render
   *                 at native resolution rather than CSS-px) */
  captureQuality: "fast" | "balanced" | "best";
  setCaptureQuality: (q: "fast" | "balanced" | "best") => void;
  /** Output format for captures. PNG is lossless and the default; JPEG is
   *  smaller but lossy (quality scales with `captureQuality`). */
  captureFormat: "png" | "jpeg";
  setCaptureFormat: (f: "png" | "jpeg") => void;
  /** When true, captures POST to /api/screenshots and appear in the
   *  Screenshots tab. Disable for clipboard-only flows. */
  captureSaveServer: boolean;
  setCaptureSaveServer: (enabled: boolean) => void;
  /** When true, captures are written to the OS clipboard. Independent of
   *  the server-save toggle — both, either, or neither are valid. */
  captureCopyClipboard: boolean;
  setCaptureCopyClipboard: (enabled: boolean) => void;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
  setUserAvatarId: (id: string) => void;
  setTabHidden: (tab: string, hidden: boolean) => void;
  isTabVisible: (tab: string) => boolean;
  setRightTabOrder: (ids: string[]) => void;
  setLocalPresetOrder: (ids: string[]) => void;
  setRemoteProviderOrder: (ids: string[]) => void;
  setRemoteModelOrder: (provider: string, ids: string[]) => void;
  setCodeWordWrap: (enabled: boolean) => void;
  setTerminalTheme: (id: string) => void;
  setTerminalFontSize: (size: number) => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set, get) => ({
      model: "",
      presetLabel: "",
      authToken: "",
      username: "",
      userAvatarId: "ape",
      hiddenTabs: [],
      rightTabOrder: [],
      localPresetOrder: [],
      remoteProviderOrder: [],
      remoteModelOrder: {},
      codeWordWrap: true,
      terminalTheme: "nord",
      terminalFontSize: 14,
      defaultPlanMode: false,
      setDefaultPlanMode: (enabled) => set({ defaultPlanMode: enabled }),
      defaultMaxRounds: 16,
      setDefaultMaxRounds: (rounds) => {
        const clamped = Math.max(1, Math.min(30, Math.floor(rounds)));
        set({ defaultMaxRounds: clamped });
      },
      notifyOnResponse: true,
      setNotifyOnResponse: (enabled) => set({ notifyOnResponse: enabled }),
      dismissLiveWritePreemptWarning: false,
      setDismissLiveWritePreemptWarning: (dismissed) => set({ dismissLiveWritePreemptWarning: dismissed }),
      captureQuality: "balanced",
      setCaptureQuality: (q) => set({ captureQuality: q }),
      captureFormat: "png",
      setCaptureFormat: (f) => set({ captureFormat: f }),
      captureSaveServer: true,
      setCaptureSaveServer: (enabled) => set({ captureSaveServer: enabled }),
      captureCopyClipboard: true,
      setCaptureCopyClipboard: (enabled) => set({ captureCopyClipboard: enabled }),
      setModel: (model, label?) => set({ model, presetLabel: label ?? model }),
      setAuthToken: (token) => {
        setStoredToken(token);
        set({ authToken: token });
      },
      setUsername: (name) => set({ username: name }),
      setUserAvatarId: (id) => set({ userAvatarId: id }),
      setTabHidden: (tab, hidden) =>
        set((s) => ({
          hiddenTabs: hidden
            ? [...s.hiddenTabs.filter((t) => t !== tab), tab]
            : s.hiddenTabs.filter((t) => t !== tab),
        })),
      isTabVisible: (tab) => !get().hiddenTabs.includes(tab),
      setRightTabOrder: (ids) => set({ rightTabOrder: ids }),
      setLocalPresetOrder: (ids) => set({ localPresetOrder: ids }),
      setRemoteProviderOrder: (ids) => set({ remoteProviderOrder: ids }),
      setRemoteModelOrder: (provider, ids) =>
        set((s) => ({ remoteModelOrder: { ...s.remoteModelOrder, [provider]: ids } })),
      setCodeWordWrap: (enabled) => set({ codeWordWrap: enabled }),
      setTerminalTheme: (id) => set({ terminalTheme: id }),
      setTerminalFontSize: (size) => set({ terminalFontSize: Math.max(8, Math.min(24, size)) }),
    }),
    {
      name: "bonobo-terminal-settings",
      // v4: default flipped to `nord` (cool slate/blue) — blends with the
      // app chrome better than the previous gruvbox auto-promotion. Only
      // promote untouched-`default` users; anyone who deliberately picked
      // gruvbox/catppuccin/etc. keeps their choice.
      // v6: dropped `native` capture quality (getDisplayMedia rarely
      // supported); coerce stale persisted value → `best`.
      version: 6,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Record<string, unknown>;
        if (version < 4 && state.terminalTheme === "default") {
          state.terminalTheme = "nord";
        }
        if (version < 5 && state.notifyOnResponse === undefined) {
          state.notifyOnResponse = true;
        }
        if (version < 6 && state.captureQuality === "native") {
          state.captureQuality = "best";
        }
        return state as unknown as SettingsStore;
      },
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
        username: state.username,
        userAvatarId: state.userAvatarId,
        hiddenTabs: state.hiddenTabs,
        rightTabOrder: state.rightTabOrder,
        localPresetOrder: state.localPresetOrder,
        remoteProviderOrder: state.remoteProviderOrder,
        remoteModelOrder: state.remoteModelOrder,
        codeWordWrap: state.codeWordWrap,
        terminalTheme: state.terminalTheme,
        terminalFontSize: state.terminalFontSize,
        defaultPlanMode: state.defaultPlanMode,
        notifyOnResponse: state.notifyOnResponse,
        dismissLiveWritePreemptWarning: state.dismissLiveWritePreemptWarning,
        captureQuality: state.captureQuality,
        captureFormat: state.captureFormat,
        captureSaveServer: state.captureSaveServer,
        captureCopyClipboard: state.captureCopyClipboard,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
