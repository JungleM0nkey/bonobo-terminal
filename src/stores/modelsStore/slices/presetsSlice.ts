import type { StateCreator } from "zustand";
import { ModelPresetListSchema } from "@bonobo/shared-schemas";
import { fetchJsonValidated } from "../../../services/api.js";
import { dedupPresetsLoad } from "../helpers/presetsInflight.js";
import type { ModelsStore, PresetsSlice } from "../types.js";

export const createPresetsSlice: StateCreator<ModelsStore, [], [], PresetsSlice> = (
  set,
) => ({
  localPresets: [],
  localPresetsLoaded: false,

  loadPresets: async () => {
    // Concurrent callers (StrictMode double-fires, simultaneous
    // presetChangedSeq bumps, slashCommands cache misses) all share one
    // request. The promise is cleared when it settles, so the next bump
    // genuinely refetches.
    return dedupPresetsLoad(async () => {
      try {
        const data = await fetchJsonValidated(
          "/api/llama/presets",
          ModelPresetListSchema,
        );
        // Always flip `loaded` — even on a null/empty response — so consumers
        // can tell "we tried and got nothing" from "still loading".
        set({ localPresets: data ?? [], localPresetsLoaded: true });
      } catch (err) {
        // Surface in devtools so schema drift / network outages don't
        // silently leave consumers staring at an empty preset list. Still
        // flip `loaded` so the UI doesn't spin forever.
        console.error("[modelsStore] loadPresets failed:", err);
        set({ localPresetsLoaded: true });
      }
    });
  },
});
