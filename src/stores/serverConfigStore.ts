import { create } from "zustand";
import { fetchJson } from "../services/api.js";

interface ServerConfig {
  maxRoundsDefault: number;
  maxRoundsCeiling: number;
}

interface ServerConfigStore {
  /** Hard ceiling for per-conversation `maxRoundsOverride`. Defaults to 30
   *  (the server's default) until the first fetch resolves. Used by
   *  `<ContinueTaskBanner>` and `conversationStore.setMaxRoundsOverride`
   *  so a non-default `BONOBO_MAX_ROUNDS_CEILING` env doesn't get silently
   *  mis-clamped on the client. */
  maxRoundsCeiling: number;
  /** Server's `MAX_ROUNDS` default. Surfaces to the UI for "+N" math and
   *  the "Cap at default" affordance label. */
  maxRoundsDefault: number;
  /** Flips true after the first successful fetch; consumers can fall back
   *  to the defaults until then. */
  loaded: boolean;
  /** Idempotent: safe to call multiple times. The first in-flight fetch
   *  is shared via a module-level promise to avoid duplicate requests. */
  refresh: () => Promise<void>;
}

let pendingFetch: Promise<void> | null = null;

export const useServerConfigStore = create<ServerConfigStore>((set) => ({
  maxRoundsCeiling: 30,
  maxRoundsDefault: 16,
  loaded: false,
  refresh: async () => {
    if (pendingFetch) return pendingFetch;
    pendingFetch = (async () => {
      const data = await fetchJson<ServerConfig>("/api/system/config");
      if (data) {
        set({
          maxRoundsCeiling: data.maxRoundsCeiling,
          maxRoundsDefault: data.maxRoundsDefault,
          loaded: true,
        });
      }
    })().finally(() => {
      pendingFetch = null;
    });
    return pendingFetch;
  },
}));

/** Sync accessor for the current ceiling — used by zustand store callbacks
 *  that can't await (e.g. `conversationStore.setMaxRoundsOverride`). */
export function getMaxRoundsCeiling(): number {
  return useServerConfigStore.getState().maxRoundsCeiling;
}

/** Sync accessor for the current default. */
export function getMaxRoundsDefault(): number {
  return useServerConfigStore.getState().maxRoundsDefault;
}
