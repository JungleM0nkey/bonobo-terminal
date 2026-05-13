/**
 * One-shot smoke test for the install_model_for_hardware pipeline. Boots
 * just enough of the install pipeline to drive a real download against HF
 * and prove the post-merge wiring (Group API + maxBytes bypass + EasyDL
 * 1.x chunk regex) works end-to-end. Run via:
 *   cd server && bun run scripts/smokeInstall.ts
 */

import {
  startPipeline,
  createInstallRun,
  getInstallRun,
  installPipelineEvents,
} from "../src/services/modelPortal/installPipeline/index.js";
import { patchInstallRun } from "../src/services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineEvent } from "../src/services/modelPortal/installPipeline/types.js";

const QUERY = "qwen3 0.6b";
const REPO = "Qwen/Qwen3-0.6B-GGUF";

console.log(`[smoke] starting install: ${QUERY} (pinned ${REPO})`);

// Qwen3-0.6B-GGUF only ships Q8_0 — `balanced`/`fast` reject it as "no
// usable quants"; `max` accepts. See installPipeline.live.ts line 116.
const runId = createInstallRun({ query: QUERY, quality: "max", ctxTarget: 8192 });
patchInstallRun(runId, { candidateRepo: REPO });
console.log(`[smoke] runId=${runId}`);

const startedAt = Date.now();
let lastPct = 0;

installPipelineEvents.on("event", (e: PipelineEvent) => {
  if (e.runId !== runId) return;
  const t = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (e.type === "phase") {
    console.log(`[smoke] +${t}s phase=${e.phase}`);
  } else if (e.type === "progress") {
    if (e.bytesTotal > 0) {
      const pct = Math.floor((e.bytesDone / e.bytesTotal) * 100);
      if (pct >= lastPct + 10) {
        console.log(`[smoke] +${t}s download ${pct}% (${(e.bytesDone / 1024 / 1024).toFixed(1)} / ${(e.bytesTotal / 1024 / 1024).toFixed(1)} MB)`);
        lastPct = pct;
      }
    }
  } else if (e.type === "log") {
    if (e.level !== "info") console.log(`[smoke] +${t}s log[${e.level}]: ${e.message}`);
  } else if (e.type === "done") {
    console.log(`[smoke] +${t}s done preset=${e.presetId} tps=${e.tps.toFixed(2)}`);
  }
});

await startPipeline(runId);

const final = getInstallRun(runId);
console.log(`[smoke] final status=${final?.status} failedPhase=${final?.failedPhase ?? "—"}`);
console.log(`[smoke] presetId=${final?.presetId ?? "—"} chosenFile=${final?.chosenFile ?? "—"}`);
if (final?.errorMessage) console.log(`[smoke] errorMessage=${final.errorMessage}`);
console.log(`[smoke] elapsed=${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

process.exit(final?.status === "done" ? 0 : 1);
