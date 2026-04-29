/**
 * Autotune phase: asks a remote LLM to suggest inference params, validates,
 * merges into preset-overrides.json. Failures here are non-fatal because the
 * model is already installed + benched. Outcome is recorded in tuneSummary.
 */

import { runAutoTune } from "../../../llama/tuning/autoTuneService.js";
import { findPreset } from "../../../../config/modelPresets.js";
import { mergeOverridesFor, resolvePreset } from "../../../../config/presetOverrides.js";
import type { PhaseResult, PipelineCtx } from "../types.js";
import { pickTuningBrain } from "./autotuneBrain.js";
import type { OverridableFields } from "../../../../config/presetOverrides.js";

export async function autotunePhase(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) {
    return { kind: "fail", error: new Error("autotunePhase: presetId missing") };
  }
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const brain = pickTuningBrain();
  if (!brain) {
    return {
      kind: "advance",
      patch: {
        tuneSummary: "auto-tune skipped — no remote preset with API key configured",
      },
    };
  }

  const localPreset = findPreset(presetId);
  const resolvedPreset = resolvePreset(presetId);
  if (!localPreset || !resolvedPreset) {
    return {
      kind: "fail",
      error: new Error(`preset ${presetId} not found after install`),
    };
  }

  try {
    const result = await runAutoTune({
      presetId,
      resolvedPreset,
      localPreset,
      remotePreset: brain.preset,
      apiKey: brain.apiKey,
    });
    if (result.suggestions && Object.keys(result.suggestions).length > 0) {
      mergeOverridesFor(presetId, result.suggestions as Partial<OverridableFields>);
    }
    return { kind: "advance", patch: { tuneSummary: result.summary } };
  } catch (err) {
    return {
      kind: "advance",
      patch: { tuneSummary: `auto-tune failed: ${(err as Error).message}` },
    };
  }
}
