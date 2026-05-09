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
  type PipelineEvent,
} from "../../../services/modelPortal/installPipeline/index.js";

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
