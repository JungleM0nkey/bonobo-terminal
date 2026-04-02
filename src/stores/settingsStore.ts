import { create } from "zustand";
import { persist } from "zustand/middleware";
import { setAuthToken as setStoredToken } from "../services/api.js";

export interface SettingsStore {
  model: string;
  presetLabel: string;
  authToken: string;
  username: string;
  setModel: (model: string, label?: string) => void;
  setAuthToken: (token: string) => void;
  setUsername: (name: string) => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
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
    }),
    {
      name: "bonobo-terminal-settings",
      partialize: (state) => ({
        model: state.model,
        presetLabel: state.presetLabel,
        authToken: state.authToken,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.authToken) {
          setStoredToken(state.authToken);
        }
      },
    }
  )
);
