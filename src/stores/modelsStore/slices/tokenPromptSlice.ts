import type { StateCreator } from "zustand";
import type { ModelsStore, TokenPromptSlice } from "../types.js";

export const createTokenPromptSlice: StateCreator<
  ModelsStore,
  [],
  [],
  TokenPromptSlice
> = (set) => ({
  tokenPromptOpen: false,
  tokenPromptReason: null,

  openTokenPrompt: (reason) => set({ tokenPromptOpen: true, tokenPromptReason: reason }),
  closeTokenPrompt: () => set({ tokenPromptOpen: false, tokenPromptReason: null }),
});
