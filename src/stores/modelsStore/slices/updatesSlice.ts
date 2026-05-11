import type { StateCreator } from "zustand";
import { apiCheckUpdates, apiGetUpdates } from "../../../services/modelPortalApi.js";
import { routePortalError } from "../helpers/routePortalError.js";
import type { ModelsStore, UpdatesSlice } from "../types.js";

export const createUpdatesSlice: StateCreator<ModelsStore, [], [], UpdatesSlice> = (
  set,
  get,
) => ({
  updates: [],
  lastUpdateCheckAt: null,

  loadUpdatesCached: async () => {
    try {
      const { data, tokenHint } = await apiGetUpdates();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ updates: data });
    } catch (err) {
      console.error("[modelsStore] loadUpdatesCached error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    }
  },

  runUpdateCheck: async (force = false) => {
    try {
      const { data, tokenHint } = await apiCheckUpdates(force);
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({ updates: data, lastUpdateCheckAt: Date.now() });
    } catch (err) {
      console.error("[modelsStore] runUpdateCheck error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    }
  },
});
