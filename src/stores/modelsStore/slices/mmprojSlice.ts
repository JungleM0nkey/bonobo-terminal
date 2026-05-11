import type { StateCreator } from "zustand";
import type { MmprojSlice, ModelsStore } from "../types.js";

export const createMmprojSlice: StateCreator<ModelsStore, [], [], MmprojSlice> = (
  set,
  get,
) => ({
  pendingMmprojPrompt: null,

  resolveMmprojPrompt: async (include) => {
    const prompt = get().pendingMmprojPrompt;
    if (!prompt) return;
    // Clear first so the modal closes immediately; the re-issued download
    // is tracked via activeDownloads like any other.
    set({ pendingMmprojPrompt: null });
    try {
      await get().startDownload({
        repoId: prompt.repoId,
        filename: prompt.filename,
        includeMmproj: include,
      });
    } catch (err) {
      console.error("[modelsStore] resolveMmprojPrompt error:", err);
    }
  },

  dismissMmprojPrompt: () => set({ pendingMmprojPrompt: null }),
});
