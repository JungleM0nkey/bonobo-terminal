/**
 * Macro tool that drives the full install pipeline. Approval is requested
 * once at the call site (write tier); progress streams via the pipeline's
 * SSE bus to /api/install-runs/:id/sse.
 *
 * Returns a JSON-encoded result string so callers can parse the status union.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  startPipeline,
  createInstallRun,
  getInstallRun,
  isPipelineActive,
  getActiveRunId,
  type Quality,
} from "../../services/modelPortal/installPipeline/index.js";
import { patchInstallRun } from "../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  getInstalledModel,
  listInstalledModels,
} from "../../services/stores/modelPortalStore.js";

interface Args {
  query?: string;
  repoId?: string;
  filename?: string;
  quality?: Quality;
  ctxTarget?: number;
  activate?: boolean;
}

registerTool("install_model_for_hardware", async (rawArgs) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.query || typeof args.query !== "string") {
    throw new Error("install_model_for_hardware: 'query' is required");
  }
  const quality: Quality = args.quality ?? "balanced";
  const ctxTarget = args.ctxTarget ?? 16384;

  // Idempotency short-circuit: if the user pinned a repoId (and optionally a
  // filename) and a matching row already exists in installed_models, return
  // immediately without entering the pipeline. Phase A only — no resolve-time
  // check; that would require touching pipeline.ts (TODO Phase B).
  if (args.repoId) {
    let hit: ReturnType<typeof getInstalledModel> = null;
    if (args.filename) {
      hit = getInstalledModel(args.repoId, args.filename);
    } else {
      const rows = listInstalledModels().filter((m) => m.repoId === args.repoId);
      if (rows.length === 1) hit = rows[0]!;
    }
    if (hit) {
      return JSON.stringify({
        status: "already_installed",
        runId: null,
        presetId: hit.presetId,
        modelPath: hit.modelPath,
        filename: hit.filename,
        repoId: hit.repoId,
      });
    }
  }

  if (isPipelineActive()) {
    return JSON.stringify({ status: "busy", activeRunId: getActiveRunId() });
  }

  const runId = createInstallRun({ query: args.query, quality, ctxTarget });
  if (args.repoId) patchInstallRun(runId, { candidateRepo: args.repoId });

  await startPipeline(runId);

  const final = getInstallRun(runId);
  if (!final) return JSON.stringify({ status: "failed", runId, errorMessage: "row vanished" });

  switch (final.status) {
    case "done":
      return JSON.stringify({
        status: "done",
        runId,
        presetId: final.presetId,
        chosenFile: final.chosenFile,
        speedTps: final.speedTps,
        tuneSummary: final.tuneSummary,
      });
    case "awaiting_clarification":
      return JSON.stringify({
        status: "awaiting_clarification",
        runId,
        candidates: final.candidates ?? [],
      });
    case "failed":
      return JSON.stringify({
        status: "failed",
        runId,
        failedPhase: final.failedPhase,
        errorMessage: final.errorMessage,
      });
    case "cancelled":
      return JSON.stringify({ status: "cancelled", runId });
    default:
      return JSON.stringify({ status: final.status, runId });
  }
});
