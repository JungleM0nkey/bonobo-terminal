/**
 * Bench phase: runs the existing speed test (which spawns/swaps llama-server,
 * runs a short generation, persists to speed_tests). Records tokens/sec on
 * the install run so the downstream tuning phase has signal.
 */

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
    const record = await executeSpeedTest(presetId);
    return { kind: "advance", patch: { speedTps: record.tokensPerSecond } };
  } catch (err) {
    return { kind: "fail", error: err as Error };
  }
}
