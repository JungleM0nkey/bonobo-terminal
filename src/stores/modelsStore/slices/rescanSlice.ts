import type { StateCreator } from "zustand";
import { apiScanDir } from "../../../services/modelPortalApi.js";
import { routePortalError } from "../helpers/routePortalError.js";
import type { ModelsStore, RescanSlice } from "../types.js";

export const createRescanSlice: StateCreator<ModelsStore, [], [], RescanSlice> = (
  set,
  get,
) => ({
  scanning: false,
  lastScan: null,

  rescan: async () => {
    set({ scanning: true });
    try {
      const { data, tokenHint } = await apiScanDir();
      if (tokenHint) get().openTokenPrompt(tokenHint);
      set({
        lastScan: {
          adopted: data.adopted,
          autoRegistered: data.autoRegistered,
          prunedPresets: data.prunedPresets,
          residual: data.orphans.length,
        },
      });
      // Always refresh — between the last loadInstalled and this rescan the
      // watcher may have run a reconcile of its own, so even "no changes
      // from my rescan" can mean "state changed in the background".
      void get().loadInstalled();
    } catch (err) {
      console.error("[modelsStore] rescan error:", err);
      routePortalError(err, {
        openTokenPrompt: get().openTokenPrompt,
        setShapeDrift: (d) => set({ shapeDriftError: d }),
      });
    } finally {
      set({ scanning: false });
    }
  },

  clearLastScan: () => set({ lastScan: null }),
});
