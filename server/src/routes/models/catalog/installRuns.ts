/**
 * /api/install-runs/* — list/get/SSE/cancel for install pipeline runs.
 *
 * Auth is applied at the app level via app.use("*", authMiddleware) — no
 * per-route guard needed (matches the pattern in other catalog routes).
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  getInstallRun,
  listInstallRuns,
  listActiveInstallRuns,
  cancelPipeline,
  installPipelineEvents,
  startPipeline,
  createInstallRun,
  type PipelineEvent,
} from "../../../services/modelPortal/installPipeline/index.js";
import { patchInstallRun } from "../../../services/modelPortal/installPipeline/store/installRunsDb.js";

const installRunsRoutes = new Hono();

installRunsRoutes.get("/install-runs", (c) => {
  const limitRaw = Number(c.req.query("limit") ?? 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
  return c.json({
    active: listActiveInstallRuns(),
    recent: listInstallRuns(limit),
  });
});

installRunsRoutes.get("/install-runs/:id", (c) => {
  const run = getInstallRun(c.req.param("id"));
  if (!run) return c.json({ error: "not_found" }, 404);
  return c.json(run);
});

installRunsRoutes.post("/install-runs/:id/cancel", (c) => {
  const ok = cancelPipeline(c.req.param("id"));
  return c.json({ accepted: ok }, 202);
});

/**
 * POST /api/install-runs — kick off an install pipeline run. Used by the
 * onboarding ModelsStep "Install" button to launch the same pipeline the
 * `install_model_for_hardware` macro tool drives. Pipeline runs in the
 * background; clients attach to /install-runs/:id/sse for progress.
 *
 * Body: { repoId, quantHint?, capability? }
 *   - repoId is required and pins the candidate repo (skips the resolver
 *     halt that would otherwise ask the model to pick from a list).
 *   - quantHint is informational today; the resolver/picker rely on
 *     hardware probes rather than a hint string.
 *   - capability is informational; the pipeline doesn't yet wire
 *     capability-aware activation.
 */
installRunsRoutes.post("/install-runs", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    repoId?: unknown;
    quantHint?: unknown;
    capability?: unknown;
  } | null;
  if (!body || typeof body.repoId !== "string" || body.repoId.length === 0) {
    return c.json({ error: "validation: repoId (non-empty string) required" }, 400);
  }
  const runId = createInstallRun({
    query: body.repoId,
    quality: "balanced",
    ctxTarget: 16384,
  });
  patchInstallRun(runId, { candidateRepo: body.repoId });
  // Fire-and-forget: pipeline drives status via SSE; HTTP just returns the id.
  void startPipeline(runId).catch(() => {
    // pipeline records its own errors via patchInstallRun + events
  });
  return c.json({ runId }, 202);
});

installRunsRoutes.get("/install-runs/:id/sse", (c) => {
  const id = c.req.param("id");
  if (!getInstallRun(id)) return c.json({ error: "not_found" }, 404);
  return streamSSE(c, async (stream) => {
    const handler = (event: PipelineEvent) => {
      if (event.runId !== id) return;
      void stream.writeSSE({
        event: event.type,
        data: JSON.stringify(event),
      });
    };
    installPipelineEvents.on("event", handler);
    await stream.writeSSE({
      event: "snapshot",
      data: JSON.stringify(getInstallRun(id)),
    });
    await new Promise<void>((resolve) => {
      c.req.raw.signal.addEventListener("abort", () => {
        installPipelineEvents.off("event", handler);
        resolve();
      });
    });
  });
});

export { installRunsRoutes };
