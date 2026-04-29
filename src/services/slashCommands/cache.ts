/**
 * Preset cache — thin adapter over `modelsStore.localPresets`.
 *
 * Slash commands need a non-React, sync-friendly handle on the preset list.
 * Previously this module owned its own `cachedPresets` module-scope variable
 * + a fetch-on-demand routine. The lift to `modelsStore` collapses that
 * duplicate cache: the store is the single source of truth, populated at
 * app boot and refreshed on `presetChangedSeq` bumps. This file maps the
 * stored `ModelPresetEgress` rows onto the slash-command `PresetInfo` shape.
 */

import { useModelsStore } from "../../stores/modelsStore.js";
import type { ModelPresetEgress } from "@bonobo/shared-schemas";
import type { PresetInfo } from "./types";

function toPresetInfo(p: ModelPresetEgress): PresetInfo {
  return {
    id: p.id,
    label: p.label,
    description: p.briefDescription ?? p.description,
    remote: p.remote,
    vision: p.vision,
  };
}

/** Force-refresh the store's preset list. Returns the projection used by
 *  slash-command rendering. */
export async function fetchPresets(): Promise<PresetInfo[]> {
  await useModelsStore.getState().loadPresets();
  return useModelsStore.getState().localPresets.map(toPresetInfo);
}

/** Synchronous read of the store's current presets, no fetch. */
export function getCachedPresets(): PresetInfo[] {
  return useModelsStore.getState().localPresets.map(toPresetInfo);
}

/** Prefer the synchronous read; fall back to a load only when the store
 *  hasn't completed its first bootstrap yet (rare — AppLayout runs the
 *  initial load on mount). */
export async function getPresetsOrFetch(): Promise<PresetInfo[]> {
  const { localPresets, localPresetsLoaded } = useModelsStore.getState();
  if (localPresetsLoaded) return localPresets.map(toPresetInfo);
  return fetchPresets();
}
