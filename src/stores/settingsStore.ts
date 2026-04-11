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
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
  setTabHidden: (tab: string, hidden: boolean) => void;
  isTabVisible: (tab: string) => boolean;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set, get) => ({
      model: "",
      presetLabel: "",
      authToken: "",
      username: "",
      hiddenTabs: [],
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
    }),
    {
      name: "bonobo-terminal-settings",
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
        hiddenTabs: state.hiddenTabs,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
