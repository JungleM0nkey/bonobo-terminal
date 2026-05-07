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
  /** Global word-wrap preference for code blocks (per-block override via toolbar). */
  codeWordWrap: boolean;
  /** Terminal theme ID. */
  terminalTheme: string;
  /** Terminal font size in px. */
  terminalFontSize: number;
  /** Default plan mode for new conversations. */
  defaultPlanMode: boolean;
  setDefaultPlanMode: (enabled: boolean) => void;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
  setUserAvatarId: (id: string) => void;
  setTabHidden: (tab: string, hidden: boolean) => void;
  isTabVisible: (tab: string) => boolean;
  setRightTabOrder: (ids: string[]) => void;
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
      codeWordWrap: true,
      terminalTheme: "gruvbox",
      terminalFontSize: 14,
      defaultPlanMode: false,
      setDefaultPlanMode: (enabled) => set({ defaultPlanMode: enabled }),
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
      setCodeWordWrap: (enabled) => set({ codeWordWrap: enabled }),
      setTerminalTheme: (id) => set({ terminalTheme: id }),
      setTerminalFontSize: (size) => set({ terminalFontSize: Math.max(8, Math.min(24, size)) }),
    }),
    {
      name: "bonobo-terminal-settings",
      // v3: shipped default flipped from `default` (generic dark teal) to
      // `gruvbox` (warm orange/yellow/green). Existing users who never
      // explicitly chose a theme are still on `default`; promote them to
      // `gruvbox` once. Anyone on a different theme keeps their pick.
      version: 3,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<SettingsStore>;
        if (version < 3 && state.terminalTheme === "default") {
          state.terminalTheme = "gruvbox";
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
        codeWordWrap: state.codeWordWrap,
        terminalTheme: state.terminalTheme,
        terminalFontSize: state.terminalFontSize,
        defaultPlanMode: state.defaultPlanMode,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
