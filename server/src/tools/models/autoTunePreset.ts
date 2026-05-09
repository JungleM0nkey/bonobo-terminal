/**
 * Re-run auto-tune on an existing local preset. Throws if no remote tuning
 * brain is available — unlike the pipeline phase, this tool requires success.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { runAutoTune } from "../../services/llama/tuning/autoTuneService.js";
import { findPreset } from "../../config/modelPresets.js";
import {
  mergeOverridesFor,
  resolvePreset,
  type OverridableFields,
} from "../../config/presetOverrides.js";
import { pickTuningBrain } from "../../services/modelPortal/installPipeline/phases/autotuneBrain.js";

interface Args {
  presetId?: string;
}

registerTool("auto_tune_preset", async (rawArgs) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.presetId) throw new Error("auto_tune_preset: 'presetId' required");
  const brain = pickTuningBrain();
  if (!brain) throw new Error("auto_tune_preset: no remote preset with API key configured");
  const local = findPreset(args.presetId);
  const resolved = resolvePreset(args.presetId);
  if (!local || !resolved) throw new Error(`preset ${args.presetId} not found`);
  const result = await runAutoTune({
    presetId: args.presetId,
    resolvedPreset: resolved,
    localPreset: local,
    remotePreset: brain.preset,
    apiKey: brain.apiKey,
  });
  if (result.suggestions && Object.keys(result.suggestions).length > 0) {
    mergeOverridesFor(args.presetId, result.suggestions as Partial<OverridableFields>);
  }
  return JSON.stringify({
    summary: result.summary,
    suggestions: result.suggestions,
    reasoning: result.reasoning,
    remoteModel: result.remoteModel,
  });
});
