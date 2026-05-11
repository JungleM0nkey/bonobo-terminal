import type { StateCreator } from "zustand";
import { apiDeleteInstalled, apiListInstalled } from "../../../services/modelPortalApi.js";
import { useUIStore } from "../../uiStore.js";
import { routePortalError } from "../helpers/routePortalError.js";
import type { InstalledSlice, ModelsStore } from "../types.js";

export const createInstalledSlice: StateCreator<
  ModelsStore,
  [],
  [],
  InstalledSlice
> = (set, get) => ({
  installed: [],
  installedLoading: false,

  loadInstalled: async () => {
    set({ installedLoading: true });
    try {
      const { data, tokenHint } = await apiListInstalled();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ installed: data });
    } catch (err) {
      console.error("[modelsStore] loadInstalled error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    } finally {
      set({ installedLoading: false });
    }
  },

  removeInstalled: async (repoId, filename) => {
    try {
      const { tokenHint } = await apiDeleteInstalled(repoId, filename);
      if (tokenHint) get().openTokenPrompt(tokenHint);
      // Optimistically remove from state
      set((s) => ({
        installed: s.installed.filter(
          (m) => !(m.repoId === repoId && m.filename === filename),
        ),
      }));
      // Server-side `deleteInstalled` also drops the auto-preset from
      // hf-presets.json, so refresh any surfaces that read /api/llama/presets
      // (ChatInput's ModelPicker, useLocalPresets consumers, etc.).
      useUIStore.getState().signalPresetChanged();
    } catch (err) {
      console.error("[modelsStore] removeInstalled error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
      // routePortalError handles token-hint + shape-drift via its own UI
      // surfaces, but http-error / network are otherwise silent. Surface
      // every failure to the caller so DeleteModelModal can toast a red
      // "Delete failed" — losing the silent swallow that hid a backend
      // 500 (e.g. unlink EBUSY) from the user.
      throw err;
    }
  },
});
