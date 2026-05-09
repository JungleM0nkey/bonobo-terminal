/**
 * Pick the remote preset to use as autotune's "tuning brain". Returns null
 * if no remote preset has an API key configured — caller should skip
 * autotune in that case rather than failing.
 */

import { getAllPresetsIncludingHF, resolveApiKey } from "../../../../config/modelPresets.js";
import type { ModelPreset } from "../../../../config/modelPresets.js";

export interface TuningBrain {
  preset: ModelPreset;
  apiKey: string;
}

export function pickTuningBrain(): TuningBrain | null {
  for (const preset of getAllPresetsIncludingHF()) {
    if (!preset.remote || !preset.apiKeyEnv) continue;
    const apiKey = resolveApiKey(preset);
    if (apiKey) return { preset, apiKey };
  }
  return null;
}
