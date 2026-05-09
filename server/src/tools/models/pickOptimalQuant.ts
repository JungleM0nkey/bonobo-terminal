/**
 * Read-only preview: shows what install_model_for_hardware would pick for
 * a given repo, without downloading anything.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { getRepoInfo } from "../../services/modelPortal/hf/repo.js";
import { collectLocal } from "../../services/metrics/resourceCollector.js";
import {
  selectQuant,
  type QuantCandidate,
  type Quality,
} from "../../services/modelPortal/installPipeline/index.js";

const MB = 1024 * 1024;

interface Args {
  repoId?: string;
  quality?: Quality;
  ctxTarget?: number;
}

function quantTagOf(filename: string): string {
  const m = filename.match(/[\.\-_](IQ?\d(?:_\w+)*|Q\d(?:_\w+)*)\.gguf$/i);
  return m ? m[1].toUpperCase() : "UNKNOWN";
}

registerTool("pick_optimal_quant", async (rawArgs) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.repoId) throw new Error("pick_optimal_quant: 'repoId' required");
  const quality: Quality = args.quality ?? "balanced";
  const ctxTarget = args.ctxTarget ?? 16384;

  const repo = await getRepoInfo(args.repoId);
  const candidates: QuantCandidate[] = repo.siblings
    .filter((s) => /\.gguf$/i.test(s.rfilename))
    .filter((s) => !/mmproj/i.test(s.rfilename))
    .map((s) => ({
      filename: s.rfilename,
      quantTag: quantTagOf(s.rfilename),
      sizeBytes: s.size ?? 0,
      layers: null,
      contextDefault: 32768,
    }));

  const local = await collectLocal();
  const hw = {
    freeVramBytes: local.gpu
      ? Math.max(0, (local.gpu.vramTotalMB - local.gpu.vramUsedMB) * MB)
      : null,
    totalVramBytes: local.gpu ? local.gpu.vramTotalMB * MB : null,
    freeRamBytes: local.memory
      ? Math.max(0, local.memory.totalBytes - local.memory.usedBytes)
      : 0,
  };

  const pick = selectQuant(candidates, hw, { quality, ctxTarget });
  if ("error" in pick) {
    return JSON.stringify({ error: pick.error, hardware: hw, considered: candidates });
  }
  return JSON.stringify({
    chosen: pick.chosen,
    rationale: pick.rationale,
    fitVerdict: pick.fitVerdict,
    reservedKvBytes: pick.reservedKvBytes,
    alternatives: candidates.filter((c) => c.filename !== pick.chosen.filename),
    hardware: hw,
  });
});
