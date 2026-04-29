/**
 * Activate phase: hot-swap (router mode) or spawn llama-server with the new
 * preset. Idempotent — re-running is safe because llamaManager.swap
 * short-circuits if the target preset is already active.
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
    await llamaManager.swap(presetId);
    return { kind: "advance" };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
