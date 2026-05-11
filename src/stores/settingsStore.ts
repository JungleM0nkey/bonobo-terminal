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
   *  Empty = backend order. New providers append after the persisted set. */
  remoteProviderOrder: string[];
  /** Global word-wrap preference for code blocks (per-block override via toolbar). */
  codeWordWrap: boolean;
  /** Terminal theme ID. */
  terminalTheme: string;
  /** Terminal font size in px. */
  terminalFontSize: number;
  /** Default plan mode for new conversations. */
  defaultPlanMode: boolean;
  setDefaultPlanMode: (enabled: boolean) => void;
  /** Flash tab title + favicon when an assistant response finishes while
   *  the window is unfocused. */
  notifyOnResponse: boolean;
  setNotifyOnResponse: (enabled: boolean) => void;
  /** Suppress the "model is writing to this file" confirmation when the live-write
   *  trigger would discard unsaved edits on the same script. */
  dismissLiveWritePreemptWarning: boolean;
  setDismissLiveWritePreemptWarning: (dismissed: boolean) => void;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
  setUserAvatarId: (id: string) => void;
  setTabHidden: (tab: string, hidden: boolean) => void;
  isTabVisible: (tab: string) => boolean;
  setRightTabOrder: (ids: string[]) => void;
  setLocalPresetOrder: (ids: string[]) => void;
  setRemoteProviderOrder: (ids: string[]) => void;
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
      codeWordWrap: true,
      terminalTheme: "nord",
      terminalFontSize: 14,
      defaultPlanMode: false,
      setDefaultPlanMode: (enabled) => set({ defaultPlanMode: enabled }),
      notifyOnResponse: true,
      setNotifyOnResponse: (enabled) => set({ notifyOnResponse: enabled }),
      dismissLiveWritePreemptWarning: false,
      setDismissLiveWritePreemptWarning: (dismissed) => set({ dismissLiveWritePreemptWarning: dismissed }),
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
      version: 5,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<SettingsStore>;
        if (version < 4 && state.terminalTheme === "default") {
          state.terminalTheme = "nord";
        }
        if (version < 5 && state.notifyOnResponse === undefined) {
          state.notifyOnResponse = true;
        }
        return state as SettingsStore;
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
        codeWordWrap: state.codeWordWrap,
        terminalTheme: state.terminalTheme,
        terminalFontSize: state.terminalFontSize,
        defaultPlanMode: state.defaultPlanMode,
        notifyOnResponse: state.notifyOnResponse,
        dismissLiveWritePreemptWarning: state.dismissLiveWritePreemptWarning,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
