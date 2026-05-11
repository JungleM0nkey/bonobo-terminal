import type { StateCreator } from "zustand";
import type { DetailSlice, ModelsStore } from "../types.js";

export const createDetailSlice: StateCreator<ModelsStore, [], [], DetailSlice> = (
  set,
) => ({
  detailRepoId: null,
  openModelDetail: (repoId) => set({ detailRepoId: repoId }),
  closeModelDetail: () => set({ detailRepoId: null }),
});
