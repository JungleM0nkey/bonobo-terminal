/**
 * Preset cache — shared state for model preset data.
 */

import { apiFetch } from "../api";
import type { PresetInfo } from "./types";

let cachedPresets: PresetInfo[] = [];

export async function fetchPresets(): Promise<PresetInfo[]> {
  try {
    const res = await apiFetch("/api/llama/presets");
    cachedPresets = await res.json();
    return cachedPresets;
  } catch {
    return cachedPresets;
  }
}

export function getCachedPresets(): PresetInfo[] {
  return cachedPresets;
}

/** Get presets from cache, falling back to a fetch if cache is empty. */
export async function getPresetsOrFetch(): Promise<PresetInfo[]> {
  return cachedPresets.length > 0 ? cachedPresets : await fetchPresets();
}
