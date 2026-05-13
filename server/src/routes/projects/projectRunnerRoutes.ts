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

import { Hono } from "hono";
import { z } from "zod";
import { getProject } from "../../services/stores/projectStore.js";
import {
  getRunnerStore,
  detectRunConfigs,
} from "../../services/projectRunner/index.js";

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
}
