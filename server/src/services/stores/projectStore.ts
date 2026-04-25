/**
 * SQLite persistence for coding/script projects.
 *
 * Schema: projects → project_files + project_scripts + project_conversations.
 * Uses createSqliteStore for lazy init, WAL mode, and versioned migrations.
 * DB lives at ~/.bonobo-terminal/projects.db.
 */

import { join } from "path";
import { existsSync, statSync } from "fs";
import { USER_DATA_DIR } from "../../config/paths.js";
import { createSqliteStore } from "./sqliteStore.js";
import type { Database } from "bun:sqlite";

const DB_PATH = join(USER_DATA_DIR, "projects.db");

let overridePath: string | null = null;
/** Test-only helper — isolates the DB per test. Subsequent getDb() re-opens. */
export function __setDbPathForTest(path: string | null): void {
  overridePath = path;
  store.close();
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  cwd: string;
  description: string | null;
  tags: string[];
  autoDetected: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectFile {
  id: string;
  projectId: string;
  path: string;
  relativePath: string;
  language: string | null;
  addedAt: number;
  sourceTool: "write_file" | "run_code" | "exec_script" | "manual";
}

export interface ProjectFileWithStatus extends ProjectFile {
  exists: boolean;
  sizeBytes: number | null;
}

export interface ProjectScript {
  id: string;
  projectId: string;
  name: string | null;
  content: string;
  language: string;
  lastRunAt: number | null;
  lastExitCode: number | null;
  createdAt: number;
  conversationId: string | null;
}

export interface ProjectConversation {
  projectId: string;
  conversationId: string;
  linkedAt: number;
}

/** Summary returned by listProjects (includes aggregated counts). */
export interface ProjectSummary extends Project {
  fileCount: number;
  scriptCount: number;
  conversationCount: number;
  languageCounts: Record<string, number>;
}

// ---------------------------------------------------------------------------
// SQLite store
// ---------------------------------------------------------------------------

const store = createSqliteStore(() => overridePath ?? DB_PATH, {
  currentVersion: 2,
  migrate(db: Database, fromVersion: number) {
    // ALTER only when upgrading from an existing v1 schema. fromVersion === 0
    // means a brand-new DB, which will get `position` via CREATE TABLE below.
    if (fromVersion === 1) {
      db.run(`ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0`);
    }
    db.run(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cwd TEXT NOT NULL,
        description TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        auto_detected INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_proj_cwd ON projects(cwd)");
    db.run("CREATE INDEX IF NOT EXISTS idx_proj_position ON projects(position)");

    db.run(`
      CREATE TABLE IF NOT EXISTS project_files (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        language TEXT,
        added_at INTEGER NOT NULL,
        source_tool TEXT NOT NULL,
        UNIQUE(project_id, path)
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_pf_proj ON project_files(project_id)");

    db.run(`
      CREATE TABLE IF NOT EXISTS project_scripts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT,
        content TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'bash',
        last_run_at INTEGER,
        last_exit_code INTEGER,
        created_at INTEGER NOT NULL,
        conversation_id TEXT
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_ps_proj ON project_scripts(project_id)");

    db.run(`
      CREATE TABLE IF NOT EXISTS project_conversations (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, conversation_id)
      )
    `);
  },
  onReady(db: Database) {
    db.run("PRAGMA foreign_keys = ON");
  },
});

const { getDb } = store;

// ---------------------------------------------------------------------------
// Project CRUD
// ---------------------------------------------------------------------------

function rowToProject(row: Record<string, unknown>): Project {
  return {
    id: row.id as string,
    name: row.name as string,
    cwd: row.cwd as string,
    description: (row.description as string) ?? null,
    tags: JSON.parse((row.tags as string) || "[]"),
    autoDetected: !!(row.auto_detected as number),
    createdAt: row.created_at as number,
    updatedAt: row.updated_at as number,
  };
}

export function listProjects(): ProjectSummary[] {
  const db = getDb();
  const rows = db.query("SELECT * FROM projects ORDER BY position ASC, updated_at DESC").all() as Record<string, unknown>[];

  return rows.map((row) => {
    const project = rowToProject(row);

    const fileCounts = db.query(
      "SELECT language, COUNT(*) as cnt FROM project_files WHERE project_id = ? GROUP BY language"
    ).all(project.id) as { language: string | null; cnt: number }[];

    const langMap: Record<string, number> = {};
    let fileCount = 0;
    for (const { language, cnt } of fileCounts) {
      fileCount += cnt;
      if (language) langMap[language] = (langMap[language] || 0) + cnt;
    }

    const scriptCount = (db.query(
      "SELECT COUNT(*) as cnt FROM project_scripts WHERE project_id = ?"
    ).get(project.id) as { cnt: number }).cnt;

    const conversationCount = (db.query(
      "SELECT COUNT(*) as cnt FROM project_conversations WHERE project_id = ?"
    ).get(project.id) as { cnt: number }).cnt;

    return { ...project, fileCount, scriptCount, conversationCount, languageCounts: langMap };
  });
}

export function getProject(id: string): Project | null {
  const db = getDb();
  const row = db.query("SELECT * FROM projects WHERE id = ?").get(id) as Record<string, unknown> | null;
  return row ? rowToProject(row) : null;
}

export function getProjectByCwd(cwd: string): Project | null {
  const db = getDb();
  const row = db.query("SELECT * FROM projects WHERE cwd = ? ORDER BY updated_at DESC LIMIT 1").get(cwd) as Record<string, unknown> | null;
  return row ? rowToProject(row) : null;
}

export function findOrCreateAutoProject(cwd: string, name: string): Project {
  const db = getDb();

  // Use a transaction to prevent race conditions between check and insert
  const tx = db.transaction(() => {
    const existing = getProjectByCwd(cwd);
    if (existing) return existing;

    // Handle name collisions
    let finalName = name;
    let attempt = 1;
    while (attempt <= 20) {
      const dup = db.query("SELECT 1 FROM projects WHERE name = ?").get(finalName);
      if (!dup) break;
      attempt++;
      finalName = `${name} (${attempt})`;
    }

    return createProject({ name: finalName, cwd, autoDetected: true });
  });

  return tx();
}

export function createProject(data: {
  name: string;
  cwd: string;
  description?: string;
  tags?: string[];
  autoDetected?: boolean;
}): Project {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const maxPos = (db.query("SELECT MAX(position) as m FROM projects").get() as { m: number | null })?.m ?? -1;
  const position = maxPos + 1;
  db.run(
    `INSERT INTO projects (id, name, cwd, description, tags, auto_detected, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, data.name, data.cwd, data.description ?? null, JSON.stringify(data.tags ?? []), data.autoDetected ? 1 : 0, position, now, now],
  );
  return { id, name: data.name, cwd: data.cwd, description: data.description ?? null, tags: data.tags ?? [], autoDetected: !!data.autoDetected, createdAt: now, updatedAt: now };
}

export function updateProject(id: string, patch: Partial<Pick<Project, "name" | "description" | "tags">>): Project | null {
  const db = getDb();
  const existing = getProject(id);
  if (!existing) return null;

  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.name !== undefined) { sets.push("name = ?"); params.push(patch.name); }
  if (patch.description !== undefined) { sets.push("description = ?"); params.push(patch.description); }
  if (patch.tags !== undefined) { sets.push("tags = ?"); params.push(JSON.stringify(patch.tags)); }

  if (sets.length === 0) return existing;

  sets.push("updated_at = ?");
  const now = Date.now();
  params.push(now);
  params.push(id);

  db.run(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, params);
  return getProject(id);
}

export function deleteProject(id: string): boolean {
  const db = getDb();
  const result = db.run("DELETE FROM projects WHERE id = ?", [id]);
  return result.changes > 0;
}

export function reorderProjects(orderedIds: string[]): void {
  const db = getDb();
  const tx = db.transaction(() => {
    for (let i = 0; i < orderedIds.length; i++) {
      db.run("UPDATE projects SET position = ? WHERE id = ?", [i, orderedIds[i]]);
    }
  });
  tx();
}

// ---------------------------------------------------------------------------
// Project files
// ---------------------------------------------------------------------------

export function listProjectFiles(projectId: string): ProjectFileWithStatus[] {
  const db = getDb();
  const rows = db.query(
    "SELECT * FROM project_files WHERE project_id = ? ORDER BY added_at DESC"
  ).all(projectId) as Record<string, unknown>[];

  return rows.map((row) => {
    const filePath = row.path as string;
    let fileExists = false;
    let sizeBytes: number | null = null;
    try {
      const stat = statSync(filePath);
      fileExists = true;
      sizeBytes = stat.size;
    } catch { /* file missing */ }

    return {
      id: row.id as string,
      projectId: row.project_id as string,
      path: filePath,
      relativePath: row.relative_path as string,
      language: (row.language as string) ?? null,
      addedAt: row.added_at as number,
      sourceTool: row.source_tool as ProjectFile["sourceTool"],
      exists: fileExists,
      sizeBytes,
    };
  });
}

export function addFileToProject(
  projectId: string,
  file: { path: string; relativePath: string; language?: string; sourceTool: string },
): ProjectFile | null {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  try {
    const result = db.run(
      `INSERT OR IGNORE INTO project_files (id, project_id, path, relative_path, language, added_at, source_tool)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, projectId, file.path, file.relativePath, file.language ?? null, now, file.sourceTool],
    );
    if (result.changes === 0) return null; // duplicate
    touchProject(projectId);
    return { id, projectId, path: file.path, relativePath: file.relativePath, language: file.language ?? null, addedAt: now, sourceTool: file.sourceTool as ProjectFile["sourceTool"] };
  } catch {
    return null;
  }
}

export function removeProjectFile(fileId: string): boolean {
  const db = getDb();
  const result = db.run("DELETE FROM project_files WHERE id = ?", [fileId]);
  return result.changes > 0;
}

// ---------------------------------------------------------------------------
// Project scripts
// ---------------------------------------------------------------------------

export function listProjectScripts(projectId: string): ProjectScript[] {
  const db = getDb();
  const rows = db.query(
    "SELECT * FROM project_scripts WHERE project_id = ? ORDER BY created_at DESC"
  ).all(projectId) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: row.id as string,
    projectId: row.project_id as string,
    name: (row.name as string) ?? null,
    content: row.content as string,
    language: row.language as string,
    lastRunAt: (row.last_run_at as number) ?? null,
    lastExitCode: (row.last_exit_code as number) ?? null,
    createdAt: row.created_at as number,
    conversationId: (row.conversation_id as string) ?? null,
  }));
}

export function addProjectScript(
  projectId: string,
  data: { name?: string; content: string; language: string; conversationId?: string },
): ProjectScript {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  db.run(
    `INSERT INTO project_scripts (id, project_id, name, content, language, created_at, conversation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, projectId, data.name ?? null, data.content, data.language, now, data.conversationId ?? null],
  );
  touchProject(projectId);
  return { id, projectId, name: data.name ?? null, content: data.content, language: data.language, lastRunAt: null, lastExitCode: null, createdAt: now, conversationId: data.conversationId ?? null };
}

export function getProjectScript(scriptId: string): ProjectScript | null {
  const db = getDb();
  const row = db.query("SELECT * FROM project_scripts WHERE id = ?").get(scriptId) as Record<string, unknown> | null;
  if (!row) return null;
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    name: (row.name as string) ?? null,
    content: row.content as string,
    language: row.language as string,
    lastRunAt: (row.last_run_at as number) ?? null,
    lastExitCode: (row.last_exit_code as number) ?? null,
    createdAt: row.created_at as number,
    conversationId: (row.conversation_id as string) ?? null,
  };
}

export function updateScriptRun(scriptId: string, exitCode: number): void {
  const db = getDb();
  db.run(
    "UPDATE project_scripts SET last_run_at = ?, last_exit_code = ? WHERE id = ?",
    [Date.now(), exitCode, scriptId],
  );
}

export function updateScriptContent(scriptId: string, patch: { content?: string; name?: string }): ProjectScript | null {
  const db = getDb();
  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.content !== undefined) { sets.push("content = ?"); params.push(patch.content); }
  if (patch.name !== undefined) { sets.push("name = ?"); params.push(patch.name); }
  if (sets.length === 0) return getProjectScript(scriptId);

  params.push(scriptId);
  db.run(`UPDATE project_scripts SET ${sets.join(", ")} WHERE id = ?`, params);
  return getProjectScript(scriptId);
}

export function removeProjectScript(scriptId: string): boolean {
  const db = getDb();
  const result = db.run("DELETE FROM project_scripts WHERE id = ?", [scriptId]);
  return result.changes > 0;
}

/**
 * Resolve an absolute filesystem path to the project script that most likely
 * represents it. Match strategy:
 *   1. Find the project whose `cwd` is the longest prefix of `absPath`.
 *   2. In that project, look for a script whose `name` equals the relative
 *      path under `cwd`, or falls back to the basename.
 *   3. Prefer the most-recently-created script on collisions.
 * Returns null when no project contains the path, or no script matches.
 */
export function findScriptByPath(absPath: string): { projectId: string; scriptId: string } | null {
  if (!absPath) return null;
  const db = getDb();

  // Longest cwd prefix wins (handles nested projects).
  const projects = listProjects();
  let match: { id: string; cwd: string } | null = null;
  for (const p of projects) {
    const cwdWithSep = p.cwd.endsWith("/") ? p.cwd : `${p.cwd}/`;
    if (absPath === p.cwd || absPath.startsWith(cwdWithSep)) {
      if (!match || p.cwd.length > match.cwd.length) match = { id: p.id, cwd: p.cwd };
    }
  }
  if (!match) return null;

  const relative = absPath === match.cwd
    ? ""
    : absPath.slice(match.cwd.endsWith("/") ? match.cwd.length : match.cwd.length + 1);
  const base = relative.includes("/") ? relative.slice(relative.lastIndexOf("/") + 1) : relative;

  const row = db
    .query(
      "SELECT id FROM project_scripts WHERE project_id = ? AND (name = ? OR name = ?) ORDER BY (name = ?) DESC, created_at DESC LIMIT 1",
    )
    .get(match.id, relative, base, relative) as { id?: string } | null;
  if (!row?.id) return null;
  return { projectId: match.id, scriptId: row.id };
}

// ---------------------------------------------------------------------------
// Project conversations
// ---------------------------------------------------------------------------

export function listProjectConversations(projectId: string): ProjectConversation[] {
  const db = getDb();
  const rows = db.query(
    "SELECT * FROM project_conversations WHERE project_id = ? ORDER BY linked_at DESC"
  ).all(projectId) as Record<string, unknown>[];

  return rows.map((row) => ({
    projectId: row.project_id as string,
    conversationId: row.conversation_id as string,
    linkedAt: row.linked_at as number,
  }));
}

export function linkConversation(projectId: string, conversationId: string): void {
  const db = getDb();
  db.run(
    `INSERT OR IGNORE INTO project_conversations (project_id, conversation_id, linked_at)
     VALUES (?, ?, ?)`,
    [projectId, conversationId, Date.now()],
  );
  touchProject(projectId);
}

export function unlinkConversation(projectId: string, conversationId: string): boolean {
  const db = getDb();
  const result = db.run(
    "DELETE FROM project_conversations WHERE project_id = ? AND conversation_id = ?",
    [projectId, conversationId],
  );
  return result.changes > 0;
}

/** Reverse lookup: find all projects linked to a given conversation. */
export function getProjectsForConversation(conversationId: string): ProjectSummary[] {
  const db = getDb();
  const rows = db.query(
    `SELECT p.* FROM projects p
     INNER JOIN project_conversations pc ON pc.project_id = p.id
     WHERE pc.conversation_id = ?
     ORDER BY pc.linked_at DESC`,
  ).all(conversationId) as Record<string, unknown>[];

  return rows.map((row) => {
    const project = rowToProject(row);

    const fileCounts = db.query(
      "SELECT language, COUNT(*) as cnt FROM project_files WHERE project_id = ? GROUP BY language"
    ).all(project.id) as { language: string | null; cnt: number }[];

    const langMap: Record<string, number> = {};
    let fileCount = 0;
    for (const { language, cnt } of fileCounts) {
      fileCount += cnt;
      if (language) langMap[language] = (langMap[language] || 0) + cnt;
    }

    const scriptCount = (db.query(
      "SELECT COUNT(*) as cnt FROM project_scripts WHERE project_id = ?"
    ).get(project.id) as { cnt: number }).cnt;

    const conversationCount = (db.query(
      "SELECT COUNT(*) as cnt FROM project_conversations WHERE project_id = ?"
    ).get(project.id) as { cnt: number }).cnt;

    return { ...project, fileCount, scriptCount, conversationCount, languageCounts: langMap };
  });
}

// ---------------------------------------------------------------------------
// File content
// ---------------------------------------------------------------------------

export async function readProjectFileContent(filePath: string): Promise<string | null> {
  try {
    if (!existsSync(filePath)) return null;
    return await Bun.file(filePath).text();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function touchProject(projectId: string): void {
  const db = getDb();
  db.run("UPDATE projects SET updated_at = ? WHERE id = ?", [Date.now(), projectId]);
}

export const closeProjectDb = store.close;
