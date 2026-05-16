/**
 * Macro tool that drives the full install pipeline. Approval is requested
 * once at the call site (write tier); progress streams via the pipeline's
 * SSE bus to /api/install-runs/:id/sse AND — Phase C2, 2026-05-13 — into
 * the parent chat SSE stream as `install_progress` events so the chat UI
 * can render the run inline without a separate subscription.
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
import { installPipelineEvents } from "../../services/modelPortal/installPipeline/events.js";
import { patchInstallRun } from "../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  getInstalledModel,
  listInstalledModels,
} from "../../services/stores/modelPortalStore.js";
import type { PipelineEvent, Phase } from "../../services/modelPortal/installPipeline/types.js";
import type { InstallProgressEvent } from "@bonobo/shared-schemas";

/** Subset of server-side Phase that the chat SSE schema accepts. "pending"
 *  is internal state and never sent over the wire. */
type WirePhase = InstallProgressEvent["phase"];
function toWirePhase(phase: Phase | null): WirePhase | null {
  if (phase === null || phase === "pending") return null;
  return phase;
}

/** Throttle byte-progress events to ~1Hz so a fast download doesn't
 *  flood the chat SSE channel. Phase + status events are never throttled. */
const INSTALL_PROGRESS_HZ_MS = 1000;

interface Args {
  query?: string;
  repoId?: string;
  filename?: string;
  quality?: Quality;
  ctxTarget?: number;
  activate?: boolean;
}

registerTool("install_model_for_hardware", async (rawArgs, ctx) => {
  const args = (rawArgs ?? {}) as Args;
  const hasQuery = typeof args.query === "string" && args.query.length > 0;
  const hasRepoId = typeof args.repoId === "string" && args.repoId.length > 0;
  if (!hasQuery && !hasRepoId) {
    throw new Error(
      "install_model_for_hardware: provide either 'query' (free-text search, e.g. \"qwen3 8b instruct\") " +
        "or 'repoId' (exact HF repo, e.g. \"unsloth/Qwen3-8B-GGUF\"). Both may be passed together; " +
        "when only repoId is given, the resolver skips search and pins that repo directly.",
    );
  }
  // When the caller pinned a repoId without a query, synthesize one from the
  // repo's name segment. The pipeline's resolve phase short-circuits on
  // `candidateRepo` (set below) so the synthetic query is never used for HF
  // search — it only satisfies the install_runs.query NOT NULL column and
  // shows up in run history for debugging.
  const effectiveQuery: string = hasQuery
    ? (args.query as string)
    : (args.repoId as string).split("/").pop() ?? (args.repoId as string);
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

  const runId = createInstallRun({ query: effectiveQuery, quality, ctxTarget });
  if (args.repoId) patchInstallRun(runId, { candidateRepo: args.repoId });

  // Phase C2 (2026-05-13): bridge installPipelineEvents → chat SSE.
  // Byte-progress events are throttled to ~1Hz; phase + log events are
  // passed through immediately. awaiting_clarification carries the
  // candidate list so the inline UI can render it without /api/install-runs.
  let lastByteEmit = 0;
  let lastWirePhase: WirePhase | null = null;
  const listener = (evt: PipelineEvent): void => {
    if (evt.runId !== runId) return;
    const emit = ctx.emitSse;
    if (!emit) return;
    if (evt.type === "phase") {
      const wire = toWirePhase(evt.phase);
      if (!wire) return; // skip "pending" — not part of the wire schema
      lastWirePhase = wire;
      const payload: InstallProgressEvent = {
        type: "install_progress",
        runId,
        phase: wire,
      };
      if (wire === "awaiting_clarification") {
        const row = getInstallRun(runId);
        if (row?.candidates) {
          payload.candidates = row.candidates as InstallProgressEvent["candidates"];
        }
      }
      emit(payload);
    } else if (evt.type === "progress") {
      if (!lastWirePhase) return; // wait until we know which phase we're in
      const now = Date.now();
      if (now - lastByteEmit < INSTALL_PROGRESS_HZ_MS) return;
      lastByteEmit = now;
      emit({
        type: "install_progress",
        runId,
        phase: lastWirePhase,
        bytesDone: evt.bytesDone,
        bytesTotal: evt.bytesTotal,
      });
    } else if (evt.type === "log" && evt.level !== "info") {
      if (!lastWirePhase) return;
      emit({
        type: "install_progress",
        runId,
        phase: lastWirePhase,
        message: evt.message,
      });
    }
  };
  installPipelineEvents.on("event", listener);

  try {
    await startPipeline(runId);
  } finally {
    installPipelineEvents.off("event", listener);
  }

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
