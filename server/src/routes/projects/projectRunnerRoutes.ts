/**
 * Run-config CRUD + detection suggestions routes.
 *
 * Exported as `registerProjectRunnerRoutes(app)` so it can be attached to
 * any Hono instance.  This is wired into `projects.ts` once the WIP there is
 * finalised:
 *
 *   import { registerProjectRunnerRoutes } from "./projectRunnerRoutes.js";
 *   registerProjectRunnerRoutes(projectRoutes);
 *
 * Tasks 14 and 15 will extend this file with runner-lifecycle and
 * preview-proxy endpoints.
 */

/**
 * NOTE on auth wiring (deferred):
 *
 * The `/preview/seal-cookie` POST runs under regular Bearer auth — the host page
 * calls it with `apiFetch` to set the cookie.
 *
 * The `/preview/*` GET/POST/etc. handlers MUST bypass Bearer auth — top-level
 * browser navigations (iframe src) cannot carry custom Authorization headers.
 * Authentication is enforced inside the proxy handler via `validatePreviewToken`
 * (cookie/query carrier).
 *
 * When wiring this into the main `projects.ts` and the auth middleware chain,
 * the operator must add a path predicate that skips Bearer validation for any
 * path matching `/^\/api\/projects\/[^/]+\/runners\/[^/]+\/preview(\/[^s]|$).*` —
 * i.e. anything under `/preview/` except `seal-cookie`.
 *
 * For now (test surface) the bypass is implicit: `app.request()` doesn't run
 * middleware. In production, ensure the bypass predicate is added.
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { getProject } from "../../services/stores/projectStore.js";
import {
  getRunnerStore,
  getRunnerRegistry,
  detectRunConfigs,
  startRunner,
  stopRunner,
  restartRunner,
  proxyPreviewHttp,
  sealCookieHeader,
  SandboxUnavailableError,
  type RunnerHandle,
} from "../../services/projectRunner/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function serializeRunner(h: RunnerHandle) {
  return {
    rid: h.rid,
    configId: h.configId,
    port: h.port,
    status: h.status,
    startedAt: h.startedAt,
    exitCode: h.exitCode,
    errorReason: h.errorReason,
    previewToken: h.previewToken,
  };
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const runConfigCreateSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  framework: z
    .enum(["bun", "npm", "pnpm", "flask", "fastapi", "django", "other"])
    .optional(),
  preferredPort: z.number().int().min(1024).max(65535).optional(),
  env: z.record(z.string(), z.string()).default({}),
});

const runConfigPatchSchema = runConfigCreateSchema.partial();

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

/**
 * Mounts run-config and runner routes onto the supplied Hono app.
 *
 * Routes added here:
 *   GET    /api/projects/:id/run-configs
 *   POST   /api/projects/:id/run-configs
 *   PATCH  /api/projects/:id/run-configs/:cid
 *   DELETE /api/projects/:id/run-configs/:cid
 *   GET    /api/projects/:id/run-configs/suggestions
 *
 * Subsequent tasks (14, 15) will extend this function with runner-lifecycle
 * and preview-proxy endpoints.
 */
export function registerProjectRunnerRoutes(app: Hono): void {
  // NOTE: /suggestions must be registered BEFORE the /:cid param route so
  // Hono doesn't treat the literal string "suggestions" as a config id.

  // GET /api/projects/:id/run-configs/suggestions
  app.get("/api/projects/:id/run-configs/suggestions", async (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const suggestions = await detectRunConfigs(project.cwd);
    return c.json({ suggestions });
  });

  // GET /api/projects/:id/run-configs
  app.get("/api/projects/:id/run-configs", (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    return c.json(getRunnerStore().listForProject(project.id));
  });

  // POST /api/projects/:id/run-configs
  app.post("/api/projects/:id/run-configs", async (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const parsed = runConfigCreateSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return c.json({ error: "Invalid", details: parsed.error.flatten() }, 400);
    }
    const cfg = getRunnerStore().createConfig({
      projectId: project.id,
      ...parsed.data,
    });
    return c.json(cfg, 201);
  });

  // PATCH /api/projects/:id/run-configs/:cid
  app.patch("/api/projects/:id/run-configs/:cid", async (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const parsed = runConfigPatchSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return c.json({ error: "Invalid", details: parsed.error.flatten() }, 400);
    }
    const updated = getRunnerStore().updateConfig(c.req.param("cid"), parsed.data);
    if (!updated) return c.json({ error: "Not found" }, 404);
    return c.json(updated);
  });

  // DELETE /api/projects/:id/run-configs/:cid
  app.delete("/api/projects/:id/run-configs/:cid", (c) => {
    // Project existence check: return 204 even if project is gone (idempotent
    // deletes are fine; the config is gone either way).
    getRunnerStore().deleteConfig(c.req.param("cid"));
    return c.body(null, 204);
  });

  // ---------------------------------------------------------------------------
  // Runner lifecycle routes (Task 14)
  // ---------------------------------------------------------------------------

  // GET /api/projects/:id/runners
  app.get("/api/projects/:id/runners", (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const configs = getRunnerStore().listForProject(project.id);
    const configIds = new Set(configs.map(cfg => cfg.id));
    const all = getRunnerRegistry().listAll().filter(h => configIds.has(h.configId));
    return c.json(all.map(serializeRunner));
  });

  // POST /api/projects/:id/runners  { configId } → start
  app.post("/api/projects/:id/runners", async (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { configId?: string };
    if (!body.configId) return c.json({ error: "configId required" }, 400);
    const cfg = getRunnerStore().getConfig(body.configId);
    if (!cfg || cfg.projectId !== project.id) return c.json({ error: "config not found" }, 404);

    const existing = getRunnerRegistry().listForConfig(cfg.id)
      .find(h => h.status === "starting" || h.status === "running");
    if (existing) return c.json({ error: "already running", rid: existing.rid }, 409);

    try {
      const handle = await startRunner(cfg, project, { registry: getRunnerRegistry() });
      return c.json(serializeRunner(handle), 201);
    } catch (err: any) {
      if (err instanceof SandboxUnavailableError) {
        return c.json({ error: err.message, code: err.code }, 503);
      }
      const msg = String(err?.message ?? err);
      const status = msg.includes("cap reached") ? 429 : 500;
      return c.json({ error: msg }, status);
    }
  });

  // DELETE /api/projects/:id/runners/:rid
  app.delete("/api/projects/:id/runners/:rid", async (c) => {
    await stopRunner(c.req.param("rid"), { registry: getRunnerRegistry() });
    return c.body(null, 204);
  });

  // POST /api/projects/:id/runners/:rid/restart
  app.post("/api/projects/:id/runners/:rid/restart", async (c) => {
    const project = getProject(c.req.param("id"));
    if (!project) return c.json({ error: "Not found" }, 404);
    const handle = getRunnerRegistry().get(c.req.param("rid"));
    if (!handle) return c.json({ error: "Not found" }, 404);
    const cfg = getRunnerStore().getConfig(handle.configId);
    if (!cfg) return c.json({ error: "config gone" }, 410);
    const next = await restartRunner(handle.rid, cfg, project, { registry: getRunnerRegistry() });
    return c.json(serializeRunner(next));
  });

  // GET /api/projects/:id/runners/:rid/logs  — SSE
  app.get("/api/projects/:id/runners/:rid/logs", (c) => {
    const handle = getRunnerRegistry().get(c.req.param("rid"));
    if (!handle) return c.json({ error: "Not found" }, 404);
    return streamSSE(c, async (stream) => {
      // initial tail snapshot
      for (const e of handle.logBuffer.tail()) {
        await stream.writeSSE({ event: "log", data: JSON.stringify(e) });
      }
      await stream.writeSSE({
        event: "status",
        data: JSON.stringify({ status: handle.status, exitCode: handle.exitCode, errorReason: handle.errorReason }),
      });
      // Replay any suggestions detected before this SSE subscriber attached so
      // late-joining clients still see the chip.
      for (const s of handle.suggestions) {
        await stream.writeSSE({ event: "suggestion", data: JSON.stringify(s) });
      }
      const unsub = handle.logBuffer.subscribe(async (ev) => {
        if (ev.type === "log") {
          await stream.writeSSE({ event: "log", data: JSON.stringify(ev.entry) });
        } else {
          await stream.writeSSE({ event: "drop", data: JSON.stringify({ count: ev.count }) });
        }
      });
      const onSuggestion = (s: unknown) => {
        void stream.writeSSE({ event: "suggestion", data: JSON.stringify(s) });
      };
      handle.suggestionEvents.on("suggestion", onSuggestion);
      // Drain on shutdown of stream
      try {
        await new Promise<void>((resolve) => c.req.raw.signal.addEventListener("abort", () => resolve()));
      } finally {
        unsub();
        handle.suggestionEvents.off("suggestion", onSuggestion);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Preview proxy routes (Task 15)
  // ---------------------------------------------------------------------------

  // POST /api/projects/:id/runners/:rid/preview/seal-cookie  (Bearer-auth path)
  // NOTE: registered BEFORE the wildcard preview/* route so Hono matches the
  // literal "seal-cookie" segment and does not consume it as a proxy path.
  app.post("/api/projects/:id/runners/:rid/preview/seal-cookie", (c) => {
    const handle = getRunnerRegistry().get(c.req.param("rid"));
    if (!handle) return c.json({ error: "Not found" }, 404);
    c.header("Set-Cookie", sealCookieHeader(c.req.raw, handle, c.req.param("id")));
    return c.body(null, 204);
  });

  // ALL /api/projects/:id/runners/:rid/preview/*  (no Bearer; token-validated inside proxyPreviewHttp)
  app.all("/api/projects/:id/runners/:rid/preview/*", async (c) => {
    const handle = getRunnerRegistry().get(c.req.param("rid"));
    if (!handle) return c.json({ error: "Not found" }, 404);
    const projectId = c.req.param("id");
    const rid = c.req.param("rid");
    const prefix = `/api/projects/${projectId}/runners/${rid}/preview`;
    const url = new URL(c.req.url, "http://placeholder");
    const restPath = url.pathname.slice(prefix.length) || "/";
    return await proxyPreviewHttp(c.req.raw, handle, projectId, restPath);
  });
}
