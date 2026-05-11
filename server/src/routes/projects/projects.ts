/**
 * API routes for project management.
 *
 * CRUD for projects, files, scripts, and conversation links.
 * File content served directly via Bun.file().
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  listProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  reorderProjects,
  listProjectFiles,
  addFileToProject,
  removeProjectFile,
  listProjectScripts,
  getProjectScript,
  addProjectScript,
  upsertProjectScript,
  updateScriptRun,
  updateScriptContent,
  removeProjectScript,
  listProjectConversations,
  linkConversation,
  unlinkConversation,
  readProjectFileContent,
  getProjectsForConversation,
  findScriptByPath,
  walkProjectCwd,
} from "../../services/stores/projectStore.js";
import { runShell } from "../../services/tools/runAsUser.js";
import { extToLanguage } from "../../config/languageMap.js";
import { existsSync, mkdirSync, readdirSync } from "fs";
import { extname, relative, basename, resolve } from "path";

const projectRoutes = new Hono();

// ---------------------------------------------------------------------------
// Directory listing (for working-directory picker)
// ---------------------------------------------------------------------------

// GET /api/projects/script-by-path?path=/abs/path
// Resolves a filesystem path to (projectId, scriptId) for editor routing
// from chat tool-call results. Must be declared before the `:id` routes
// so Hono doesn't treat "script-by-path" as a project id.
projectRoutes.get("/projects/script-by-path", (c) => {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "Missing path" }, 400);
  const match = findScriptByPath(path);
  if (!match) return c.json({ error: "Not found" }, 404);
  return c.json(match);
});

// GET /api/projects/list-dirs?path=/some/path
projectRoutes.get("/projects/list-dirs", (c) => {
  const raw = c.req.query("path") || "/";
  const target = resolve(raw);
  try {
    const entries = readdirSync(target, { withFileTypes: true });
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    return c.json({ path: target, dirs });
  } catch {
    return c.json({ path: target, dirs: [] });
  }
});

// ---------------------------------------------------------------------------
// Projects CRUD
// ---------------------------------------------------------------------------

// GET /api/projects
projectRoutes.get("/projects", (c) => {
  return c.json(listProjects());
});

// GET /api/projects/by-conversation/:convId — reverse lookup (must be before :id)
projectRoutes.get("/projects/by-conversation/:convId", (c) => {
  return c.json(getProjectsForConversation(c.req.param("convId")));
});

const createSchema = z.object({
  name: z.string().min(1).max(200),
  cwd: z.string().min(1),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

// POST /api/projects
projectRoutes.post("/projects", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  // Auto-create the working directory if it doesn't exist
  const cwdPath = resolve(parsed.data.cwd);
  if (!existsSync(cwdPath)) {
    try {
      mkdirSync(cwdPath, { recursive: true });
    } catch {
      return c.json({ error: "Could not create directory" }, 400);
    }
  }

  const project = createProject({ ...parsed.data, cwd: cwdPath });
  return c.json(project, 201);
});

// PATCH /api/projects/reorder — must be before :id routes so Hono matches it (not :id with id="reorder")
const reorderSchema = z.object({
  orderedIds: z.array(z.string().min(1)),
});

projectRoutes.patch("/projects/reorder", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = reorderSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  const { orderedIds } = parsed.data;

  // Reject duplicates — without this, a single id repeated in the list silently
  // takes the position of its last occurrence and other rows keep stale positions.
  if (new Set(orderedIds).size !== orderedIds.length) {
    return c.json({ error: "orderedIds contains duplicate ids" }, 400);
  }

  // Reject unknown ids — UPDATE … WHERE id=? affects 0 rows for unknowns and
  // would otherwise return 200 with a partially-applied reorder.
  if (orderedIds.length > 0) {
    const known = new Set(listProjects().map((p) => p.id));
    const unknown = orderedIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      return c.json({ error: "orderedIds contains unknown ids", details: { unknown } }, 400);
    }
  }

  reorderProjects(orderedIds);
  return c.json(listProjects());
});

// GET /api/projects/:id
projectRoutes.get("/projects/:id", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  return c.json(project);
});

const patchSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
});

// PATCH /api/projects/:id
projectRoutes.patch("/projects/:id", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  const updated = updateProject(c.req.param("id"), parsed.data);
  if (!updated) return c.json({ error: "Not found" }, 404);
  return c.json(updated);
});

// DELETE /api/projects/:id
projectRoutes.delete("/projects/:id", (c) => {
  deleteProject(c.req.param("id"));
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Project files
// ---------------------------------------------------------------------------

// GET /api/projects/:id/files
projectRoutes.get("/projects/:id/files", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  return c.json(listProjectFiles(project.id));
});

const addFileSchema = z.object({
  path: z.string().min(1),
});

// POST /api/projects/:id/files  (manual add)
projectRoutes.post("/projects/:id/files", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = addFileSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  const absPath = resolve(project.cwd, parsed.data.path);
  const relPath = relative(project.cwd, absPath);
  const ext = extname(absPath);
  const language = extToLanguage(ext) ?? undefined;

  const file = addFileToProject(project.id, {
    path: absPath,
    relativePath: relPath.startsWith("..") ? basename(absPath) : relPath,
    language,
    sourceTool: "manual",
  });
  if (!file) return c.json({ error: "File already tracked" }, 409);
  return c.json(file, 201);
});

// DELETE /api/projects/:id/files/:fileId
projectRoutes.delete("/projects/:id/files/:fileId", (c) => {
  const files = listProjectFiles(c.req.param("id"));
  const file = files.find((f) => f.id === c.req.param("fileId"));
  if (!file) return c.json({ error: "Not found" }, 404);
  removeProjectFile(file.id);
  return c.body(null, 204);
});

// POST /api/projects/:id/sync
// Walks the project cwd, registers untracked files in project_files, and
// (by default) also upserts project_scripts rows so the live-write editor
// can wire up on subsequent writes. Mirrors the `sync_project_files` LLM
// tool but is callable directly from the UI without going through chat.
const syncSchema = z.object({
  scripts: z.boolean().optional(),
});
projectRoutes.post("/projects/:id/sync", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);

  let body: unknown = {};
  try { body = await c.req.json(); } catch { /* empty body is fine */ }
  const parsed = syncSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
  const upsertScripts = parsed.data.scripts !== false;

  const result = walkProjectCwd(project.id);
  let filesAdded = 0;
  let scriptsAdded = 0;
  let scriptsSkipped = 0;
  const MAX_SCRIPT_BYTES = 256 * 1024;

  for (const cand of result.candidates) {
    const row = addFileToProject(project.id, {
      path: cand.absPath,
      relativePath: cand.relPath,
      language: cand.language ?? undefined,
      sourceTool: "manual",
    });
    if (row) filesAdded++;

    if (upsertScripts) {
      const content = await readProjectFileContent(cand.absPath);
      if (content === null || content.length > MAX_SCRIPT_BYTES) {
        scriptsSkipped++;
        continue;
      }
      try {
        upsertProjectScript(project.id, {
          name: cand.relPath,
          content,
          language: cand.language ?? "text",
        });
        scriptsAdded++;
      } catch {
        scriptsSkipped++;
      }
    }
  }

  return c.json({
    filesAdded,
    filesSkipped: result.candidates.length - filesAdded,
    scriptsAdded,
    scriptsSkipped,
    alreadyTracked: result.trackedRelPaths.size,
    truncated: result.truncated,
  });
});

// GET /api/projects/:id/files/:fileId/content
projectRoutes.get("/projects/:id/files/:fileId/content", async (c) => {
  const files = listProjectFiles(c.req.param("id"));
  const file = files.find((f) => f.id === c.req.param("fileId"));
  if (!file) return c.json({ error: "File not found" }, 404);

  const content = await readProjectFileContent(file.path);
  if (content === null) return c.json({ error: "File not readable or missing from disk" }, 404);

  return c.json({ content, language: file.language, path: file.path, relativePath: file.relativePath });
});

// PUT /api/projects/:id/files/:fileId/content  (save file)
projectRoutes.put("/projects/:id/files/:fileId/content", async (c) => {
  const files = listProjectFiles(c.req.param("id"));
  const file = files.find((f) => f.id === c.req.param("fileId"));
  if (!file) return c.json({ error: "File not found" }, 404);
  if (!file.exists) return c.json({ error: "File does not exist on disk" }, 404);

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const { content } = body as { content?: string };
  if (typeof content !== "string") return c.json({ error: "content (string) is required" }, 400);

  try {
    await Bun.write(file.path, content);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: `Write failed: ${err}` }, 500);
  }
});

// ---------------------------------------------------------------------------
// Project scripts
// ---------------------------------------------------------------------------

// GET /api/projects/:id/scripts
projectRoutes.get("/projects/:id/scripts", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  return c.json(listProjectScripts(project.id));
});

const addScriptSchema = z.object({
  name: z.string().optional(),
  content: z.string().min(1),
  language: z.string().default("bash"),
});

// POST /api/projects/:id/scripts
projectRoutes.post("/projects/:id/scripts", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = addScriptSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  const script = addProjectScript(project.id, parsed.data);
  return c.json(script, 201);
});

// PATCH /api/projects/:id/scripts/:scriptId  (update script content)
const patchScriptSchema = z.object({
  content: z.string().optional(),
  name: z.string().optional(),
});

projectRoutes.patch("/projects/:id/scripts/:scriptId", async (c) => {
  const script = getProjectScript(c.req.param("scriptId"));
  if (!script || script.projectId !== c.req.param("id")) return c.json({ error: "Not found" }, 404);

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = patchScriptSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  const updated = updateScriptContent(script.id, parsed.data);
  if (!updated) return c.json({ error: "Update failed" }, 500);
  return c.json(updated);
});

// POST /api/projects/:id/scripts/:scriptId/run
projectRoutes.post("/projects/:id/scripts/:scriptId/run", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);

  const script = getProjectScript(c.req.param("scriptId"));
  if (!script || script.projectId !== project.id) return c.json({ error: "Script not found" }, 404);

  try {
    const result = await runShell(script.content, { cwd: project.cwd, timeout: 120_000 });
    const exitCode = result.exitCode ?? 0;
    updateScriptRun(script.id, exitCode);
    return c.json({
      output: result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : ""),
      exitCode,
    });
  } catch (err) {
    return c.json({ error: `Script execution failed: ${err}` }, 500);
  }
});

// DELETE /api/projects/:id/scripts/:scriptId
projectRoutes.delete("/projects/:id/scripts/:scriptId", (c) => {
  const script = getProjectScript(c.req.param("scriptId"));
  if (!script || script.projectId !== c.req.param("id")) return c.json({ error: "Not found" }, 404);
  removeProjectScript(script.id);
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Project conversations
// ---------------------------------------------------------------------------

// GET /api/projects/:id/conversations
projectRoutes.get("/projects/:id/conversations", (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);
  return c.json(listProjectConversations(project.id));
});

const linkConvSchema = z.object({
  conversationId: z.string().min(1),
});

// POST /api/projects/:id/conversations
projectRoutes.post("/projects/:id/conversations", async (c) => {
  const project = getProject(c.req.param("id"));
  if (!project) return c.json({ error: "Not found" }, 404);

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON" }, 400); }

  const parsed = linkConvSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);

  linkConversation(project.id, parsed.data.conversationId);
  return c.body(null, 204);
});

// DELETE /api/projects/:id/conversations/:convId
projectRoutes.delete("/projects/:id/conversations/:convId", (c) => {
  unlinkConversation(c.req.param("id"), c.req.param("convId"));
  return c.body(null, 204);
});

export { projectRoutes };
