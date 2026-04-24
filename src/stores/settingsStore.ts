import { create } from "zustand";
import { persist } from "zustand/middleware";
import { setAuthToken as setStoredToken } from "../services/api.js";

export interface SettingsStore {
  model: string;
  presetLabel: string;
  authToken: string;
  username: string;
  /** Right-panel tab keys that the user has hidden. */
  hiddenTabs: string[];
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
  setTabHidden: (tab: string, hidden: boolean) => void;
  isTabVisible: (tab: string) => boolean;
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
      hiddenTabs: [],
      codeWordWrap: false,
      terminalTheme: "default",
      terminalFontSize: 14,
      defaultPlanMode: false,
      setDefaultPlanMode: (enabled) => set({ defaultPlanMode: enabled }),
      setModel: (model, label?) => set({ model, presetLabel: label ?? model }),
      setAuthToken: (token) => {
        setStoredToken(token);
        set({ authToken: token });
      },
      setUsername: (name) => set({ username: name }),
      setTabHidden: (tab, hidden) =>
        set((s) => ({
          hiddenTabs: hidden
            ? [...s.hiddenTabs.filter((t) => t !== tab), tab]
            : s.hiddenTabs.filter((t) => t !== tab),
        })),
      isTabVisible: (tab) => !get().hiddenTabs.includes(tab),
      setCodeWordWrap: (enabled) => set({ codeWordWrap: enabled }),
      setTerminalTheme: (id) => set({ terminalTheme: id }),
      setTerminalFontSize: (size) => set({ terminalFontSize: Math.max(8, Math.min(24, size)) }),
    }),
    {
      name: "bonobo-terminal-settings",
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
        hiddenTabs: state.hiddenTabs,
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
