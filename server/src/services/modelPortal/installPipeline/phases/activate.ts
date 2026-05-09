/**
 * Activate phase: hot-swap (router mode) or spawn llama-server with the new
 * preset.
 *
 * In the current pipeline ordering, `bench` already swapped to this preset
 * before measuring, so activate is typically a no-op confirm. We guard
 * explicitly here: if the preset is already active and the manager is
 * running, skip the redundant swap (which in router mode would re-load and
 * in single-model mode would stop/restart). If for any reason the active
 * preset diverges by the time we get here, fall through to a real swap.
 */

import { llamaManager } from "../../../llama/process/llamaManager.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

export async function activatePhase(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) {
    return { kind: "fail", error: new Error("activatePhase: presetId missing") };
  }
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  try {
    const cfg = llamaManager.getConfig();
    const alreadyActive =
      cfg.activePresetId === presetId && llamaManager.status === "running";
    if (!alreadyActive) {
      await llamaManager.swap(presetId);
    }
    return { kind: "advance" };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
