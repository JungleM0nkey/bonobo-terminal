/**
 * I/O wrapper around the pure selectQuant() function. Inspects the chosen
 * repo's siblings, builds QuantCandidate records, snapshots hardware, and
 * delegates the decision to the selector.
 */

import { getRepoInfo } from "../../hf/repo.js";
import { collectLocal } from "../../../metrics/resourceCollector.js";
import type { PhaseResult, PipelineCtx } from "../types.js";
import { selectQuant, type QuantCandidate, type HardwareSnapshot } from "./selectQuant.js";

const MB = 1024 * 1024;

/** Parse the quant tag (Q5_K_M etc.) out of a GGUF filename. */
function quantTagOf(filename: string): string {
  const m = filename.match(/[\.\-_](IQ?\d(?:_\w+)*|Q\d(?:_\w+)*)\.gguf$/i);
  return m ? m[1].toUpperCase() : "UNKNOWN";
}

export async function selectQuantPhase(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  const repoId = ctx.run.candidateRepo;
  if (!repoId) {
    return { kind: "fail", error: new Error("selectQuantPhase: candidateRepo is null") };
  }

  const repo = await getRepoInfo(repoId);
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const ggufs = repo.siblings
    .filter((s) => /\.gguf$/i.test(s.rfilename))
    .filter((s) => !/mmproj/i.test(s.rfilename));
  if (ggufs.length === 0) {
    return { kind: "fail", error: new Error(`Repo ${repoId} has no .gguf files`) };
  }

  const candidates: QuantCandidate[] = ggufs.map((s) => ({
    filename: s.rfilename,
    quantTag: quantTagOf(s.rfilename),
    sizeBytes: s.size ?? 0,
    layers: null,
    contextDefault: 32768,
  }));

  const local = await collectLocal();
  const hw: HardwareSnapshot = {
    freeVramBytes: local.gpu
      ? Math.max(0, (local.gpu.vramTotalMB - local.gpu.vramUsedMB) * MB)
      : null,
    totalVramBytes: local.gpu ? local.gpu.vramTotalMB * MB : null,
    freeRamBytes: local.memory
      ? Math.max(0, local.memory.totalBytes - local.memory.usedBytes)
      : 0,
  };

  const pick = selectQuant(candidates, hw, {
    quality: ctx.run.quality,
    ctxTarget: ctx.run.ctxTarget,
  });

  if ("error" in pick) {
    if (pick.error === "no_candidates") {
      return { kind: "fail", error: new Error(`No usable GGUF quants in ${repoId}`) };
    }
    return { kind: "fail", error: new Error(`No quant in ${repoId} fits this hardware`) };
  }

  return {
    kind: "advance",
    patch: { chosenFile: pick.chosen.filename, chosenBytes: pick.chosen.sizeBytes },
  };
}
