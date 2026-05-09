/**
 * Bench phase: swaps llama-server to the just-installed preset, then runs
 * the speed test against it. Records tokens/sec on the install run so the
 * downstream tuning phase has signal.
 *
 * Why swap here (not just in `activate`)? `executeSpeedTest` only fires a
 * chat-completion at whatever model is currently loaded — it does NOT swap.
 * If we relied on the trailing `activate` phase to load the new preset,
 * bench would measure the user's *previous* model (e.g. their startup
 * preset), and tune would write overrides for the *new* preset based on the
 * *old* model's t/s. Swapping here makes bench self-consistent. The activate
 * phase is now an idempotent confirm.
 *
 * Rollback semantics: if swap or speed test fails, the new model is left
 * loaded — which is the same end-state activate would have produced anyway,
 * so the failure mode is no worse than today's ordering.
 */

import { llamaManager } from "../../../llama/process/llamaManager.js";
import { executeSpeedTest } from "../../../stores/speedTestService.js";
import type { PhaseResult, PipelineCtx } from "../types.js";

export async function benchPhase(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  const presetId = ctx.run.presetId;
  if (!presetId) {
    return {
      kind: "fail",
      error: new Error("benchPhase: presetId missing — was download finalize skipped?"),
    };
  }
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  try {
    // Swap first so the speed test measures the model we just installed,
    // not whatever was previously running.
    await llamaManager.swap(presetId);
    if (signal.aborted) return { kind: "halt", reason: "cancelled" };

    const record = await executeSpeedTest(presetId);
    return { kind: "advance", patch: { speedTps: record.tokensPerSecond } };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
