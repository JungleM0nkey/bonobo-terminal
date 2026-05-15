/**
 * SQLite persistence for coding/script projects.
 *
 * Schema: projects → project_files + project_scripts + project_conversations.
 * Uses createSqliteStore for lazy init, WAL mode, and versioned migrations.
 * DB lives at ~/.bonobo-terminal/projects.db.
 */

import { join, relative as pathRelative, extname } from "path";
import { existsSync, statSync, readdirSync, lstatSync } from "fs";
import { tmpdir } from "os";
import { extToLanguage } from "../../config/languageMap.js";
import { USER_DATA_DIR } from "../../config/paths.js";
import { createSqliteStore } from "./sqliteStore.js";
import type { Database } from "bun:sqlite";

const DB_PATH = join(USER_DATA_DIR, "projects.db");

// Cached prefix-compare for the tmpdir pollution guard. See createProject().
const TMPDIR_PREFIX = (() => {
  const t = tmpdir();
  return t.endsWith("/") ? t : `${t}/`;
})();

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
  currentVersion: 3,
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

    // v2 → v3: enable upsert-by-name for project_scripts. Required so that
    // `write_file` to the same path doesn't accumulate duplicate script rows.
    // Pre-existing duplicates (project_id, name) are deduped — keep the
    // most-recently-created row. NULL names are not deduped (multiple unnamed
    // scripts remain legal).
    if (fromVersion < 3) {
      // Use MAX(rowid) (not MAX(created_at)) as the tiebreaker. Multiple rows
      // sharing the same created_at would otherwise all match the inner select
      // and survive the DELETE, leaving the UNIQUE INDEX creation below to
      // fail.
      db.run(`
        DELETE FROM project_scripts
        WHERE name IS NOT NULL
          AND rowid NOT IN (
            SELECT MAX(rowid) FROM project_scripts
            WHERE name IS NOT NULL
            GROUP BY project_id, name
          )
      `);
    }
    db.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_ps_proj_name ON project_scripts(project_id, name) WHERE name IS NOT NULL"
    );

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
  // Defense-in-depth: if a test forgets to call __setDbPathForTest(), refuse
  // tmpdir cwds outright instead of silently leaking rows into the prod
  // ~/.bonobo-terminal/projects.db. The 2026-05-13 incident dumped ~456 fixture
  // rows this way. The projectTracker auto-detect path has a similar guard
  // (services/stores/projectTracker.ts:59) — this catches direct callers.
  if (overridePath === null) {
    if (data.cwd === tmpdir() || data.cwd.startsWith(TMPDIR_PREFIX)) {
      throw new Error(
        `projectStore: refusing to create project with cwd under $TMPDIR (${data.cwd}) ` +
          `against the production DB. Tests must call __setDbPathForTest() before createProject().`,
      );
    }
  }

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

export function updateProject(
  id: string,
  patch: Partial<Pick<Project, "name" | "description" | "tags" | "cwd">>,
): Project | null {
  const db = getDb();
  const existing = getProject(id);
  if (!existing) return null;

  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.name !== undefined) { sets.push("name = ?"); params.push(patch.name); }
  if (patch.description !== undefined) { sets.push("description = ?"); params.push(patch.description); }
  if (patch.tags !== undefined) { sets.push("tags = ?"); params.push(JSON.stringify(patch.tags)); }
  if (patch.cwd !== undefined) { sets.push("cwd = ?"); params.push(patch.cwd); }

  if (sets.length === 0) return existing;

  sets.push("updated_at = ?");
  const now = Date.now();
  params.push(now);
  params.push(id);

  const tx = db.transaction(() => {
    db.run(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, params);
    // When cwd changes, recompute `relative_path` on every tracked file. We
    // keep the absolute `path` rows even if they fall outside the new cwd —
    // they remain queryable for untrack/delete operations.
    if (patch.cwd !== undefined && patch.cwd !== existing.cwd) {
      const newCwdNorm = patch.cwd.endsWith("/") ? patch.cwd : `${patch.cwd}/`;
      const files = db.query("SELECT id, path FROM project_files WHERE project_id = ?").all(id) as { id: string; path: string }[];
      for (const f of files) {
        const rel = f.path === patch.cwd
          ? ""
          : f.path.startsWith(newCwdNorm)
            ? f.path.slice(newCwdNorm.length)
            : f.path; // outside new cwd — keep absolute as a degraded marker
        db.run("UPDATE project_files SET relative_path = ? WHERE id = ?", [rel, f.id]);
      }
    }
  });
  tx();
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

export function getProjectFile(fileId: string): ProjectFile | null {
  const db = getDb();
  const row = db.query("SELECT * FROM project_files WHERE id = ?").get(fileId) as Record<string, unknown> | null;
  if (!row) return null;
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    path: row.path as string,
    relativePath: row.relative_path as string,
    language: (row.language as string) ?? null,
    addedAt: row.added_at as number,
    sourceTool: row.source_tool as ProjectFile["sourceTool"],
  };
}

export function getProjectFileByPath(projectId: string, absPath: string): ProjectFile | null {
  const db = getDb();
  const row = db.query("SELECT * FROM project_files WHERE project_id = ? AND path = ?").get(projectId, absPath) as Record<string, unknown> | null;
  if (!row) return null;
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    path: row.path as string,
    relativePath: row.relative_path as string,
    language: (row.language as string) ?? null,
    addedAt: row.added_at as number,
    sourceTool: row.source_tool as ProjectFile["sourceTool"],
  };
}

/**
 * Update a project_files row's path + relative_path (used by `move_project_file`).
 * Returns the updated row, or null if the row was missing or the target
 * absolute path collides with an existing row in the same project.
 */
export function updateProjectFilePath(
  fileId: string,
  newAbsPath: string,
  newRelativePath: string,
): ProjectFile | null {
  const db = getDb();
  const existing = getProjectFile(fileId);
  if (!existing) return null;
  const collision = db.query(
    "SELECT id FROM project_files WHERE project_id = ? AND path = ? AND id <> ?"
  ).get(existing.projectId, newAbsPath, fileId) as { id?: string } | null;
  if (collision?.id) return null;
  db.run(
    "UPDATE project_files SET path = ?, relative_path = ? WHERE id = ?",
    [newAbsPath, newRelativePath, fileId],
  );
  touchProject(existing.projectId);
  return getProjectFile(fileId);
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

/**
 * Insert-or-update a script row keyed on (project_id, name). Used by
 * projectTracker when write_file lands under a linked project's cwd so that
 * the live-write editor wires up on the next write to the same path.
 *
 * Returns the row that ends up in the table (new or updated).
 */
export function upsertProjectScript(
  projectId: string,
  data: { name: string; content: string; language: string; conversationId?: string },
): ProjectScript {
  const db = getDb();
  // Wrap the check-then-insert/update in a transaction. Without it, two
  // concurrent write_file calls to the same path can both see "no existing
  // row" and race to INSERT — the second one then trips the unique index
  // and the content gets silently lost in projectTracker's catch.
  const tx = db.transaction((): ProjectScript => {
    const existing = db.query(
      "SELECT id FROM project_scripts WHERE project_id = ? AND name = ?"
    ).get(projectId, data.name) as { id: string } | null;

    if (existing) {
      db.run(
        "UPDATE project_scripts SET content = ?, language = ?, conversation_id = COALESCE(?, conversation_id) WHERE id = ?",
        [data.content, data.language, data.conversationId ?? null, existing.id],
      );
      touchProject(projectId);
      const row = getProjectScript(existing.id);
      if (!row) {
        // Should be impossible since we're in a transaction and the UPDATE
        // succeeded — surface loudly rather than fall through to INSERT
        // (which would create a duplicate-name row).
        throw new Error(`upsertProjectScript: row ${existing.id} disappeared mid-transaction`);
      }
      return row;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    db.run(
      `INSERT INTO project_scripts (id, project_id, name, content, language, created_at, conversation_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, projectId, data.name, data.content, data.language, now, data.conversationId ?? null],
    );
    touchProject(projectId);
    return {
      id, projectId, name: data.name, content: data.content, language: data.language,
      lastRunAt: null, lastExitCode: null, createdAt: now, conversationId: data.conversationId ?? null,
    };
  });
  return tx();
}

export function getProjectScriptByName(projectId: string, name: string): ProjectScript | null {
  const db = getDb();
  const row = db.query(
    "SELECT * FROM project_scripts WHERE project_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1"
  ).get(projectId, name) as Record<string, unknown> | null;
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

export function updateScriptContent(
  scriptId: string,
  patch: { content?: string; name?: string; language?: string },
): ProjectScript | null {
  const db = getDb();
  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.content !== undefined) { sets.push("content = ?"); params.push(patch.content); }
  if (patch.name !== undefined) { sets.push("name = ?"); params.push(patch.name); }
  if (patch.language !== undefined) { sets.push("language = ?"); params.push(patch.language); }
  if (sets.length === 0) return getProjectScript(scriptId);

  params.push(scriptId);
  db.run(`UPDATE project_scripts SET ${sets.join(", ")} WHERE id = ?`, params);

  const updated = getProjectScript(scriptId);
  if (updated) touchProject(updated.projectId);
  return updated;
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

// ---------------------------------------------------------------------------
// Directory walk (used by sync_project_files)
// ---------------------------------------------------------------------------

const DEFAULT_SKIP_DIRS = new Set([
  ".git", "node_modules", ".bun", ".next", "dist", "build", "out", "target",
  ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".cache",
  ".turbo", ".parcel-cache", ".bonobo", ".idea", ".vscode", "coverage",
]);

// Cap chosen to keep sync_project_files responsive on large trees. Anything
// larger probably means the cwd is the wrong granularity for a project.
const WALK_MAX_DEPTH = 8;
const WALK_MAX_FILES = 1000;

export interface WalkCandidate {
  absPath: string;
  relPath: string;
  language: string | null;
}

export interface WalkResult {
  candidates: WalkCandidate[];
  trackedRelPaths: Set<string>;
  truncated: boolean;
}

/** Per-file entry returned by the Files tab listing. */
export interface ProjectFileEntry {
  relativePath: string;
  language: string | null;
  sizeBytes: number;
  /** Last-modified time (ms). Acts as the effective "last access" — atime is
   *  unreliable on relatime-mounted filesystems. */
  mtimeMs: number;
  /** File birth/creation time (ms). 0 on filesystems that don't report it. */
  birthtimeMs: number;
  tracked: boolean;
  fileId: string | null;
  sourceTool: ProjectFile["sourceTool"] | null;
}

export interface ProjectFileListing {
  entries: ProjectFileEntry[];
  truncated: boolean;
}

/**
 * Walk a project's cwd, returning candidate files (those NOT already tracked
 * in project_files) plus the set of already-tracked relative paths. Skips
 * common build/cache/vendor directories and files larger than 2 MB. Caps at
 * WALK_MAX_FILES total — returns `truncated: true` when the cap is hit.
 */
export function walkProjectCwd(projectId: string): WalkResult {
  const project = getProject(projectId);
  if (!project) return { candidates: [], trackedRelPaths: new Set(), truncated: false };

  const db = getDb();
  const trackedRows = db.query(
    "SELECT relative_path FROM project_files WHERE project_id = ?",
  ).all(projectId) as { relative_path: string }[];
  const trackedRelPaths = new Set(trackedRows.map((r) => r.relative_path));

  const candidates: WalkCandidate[] = [];
  let truncated = false;

  // Allowlist for dotfiles we still want to track even though we skip dotdirs.
  const DOTFILE_ALLOWLIST = new Set([".gitignore", ".env.example", ".prettierrc", ".eslintrc"]);

  const walk = (dir: string, depth: number): boolean => {
    if (depth > WALK_MAX_DEPTH) return true;
    let entries: string[] = [];
    try { entries = readdirSync(dir); } catch { return true; }
    for (const entry of entries) {
      const full = join(dir, entry);
      // Use lstatSync so we identify symlinks and skip them — following them
      // can re-enter ancestor directories and create unbounded walks.
      let lstat;
      try { lstat = lstatSync(full); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (DEFAULT_SKIP_DIRS.has(entry)) continue;
        // Skip ANY dotdir (e.g. .github/, .vscode/) unless it's an allowlisted
        // tooling dir we explicitly want to track (none today).
        if (entry.startsWith(".")) continue;
        const cont = walk(full, depth + 1);
        if (!cont) return false;
      } else if (lstat.isFile()) {
        // Dotfiles: skip unless on the allowlist.
        if (entry.startsWith(".") && !DOTFILE_ALLOWLIST.has(entry)) continue;
        if (lstat.size > 2 * 1024 * 1024) continue;
        const rel = pathRelative(project.cwd, full);
        if (rel.startsWith("..")) continue;
        if (trackedRelPaths.has(rel)) continue;
        candidates.push({
          absPath: full,
          relPath: rel,
          language: extToLanguage(extname(full)) ?? null,
        });
        if (candidates.length >= WALK_MAX_FILES) {
          truncated = true;
          return false;
        }
      }
    }
    return true;
  };

  if (existsSync(project.cwd)) {
    walk(project.cwd, 0);
  }
  return { candidates, trackedRelPaths, truncated };
}

/**
 * Walk a project's cwd and return ALL files (tracked AND untracked) merged
 * with their tracking metadata. Mirrors walkProjectCwd's skip-dirs + dotfile
 * rules + 2 MB size cap + 1000 file cap, but does NOT short-circuit on
 * already-tracked entries — that's the only difference. Used by the Files
 * tab.
 */
export function walkAllProjectFiles(projectId: string): ProjectFileListing {
  const project = getProject(projectId);
  if (!project) return { entries: [], truncated: false };

  const db = getDb();
  const trackedRows = db.query(
    "SELECT id, relative_path, source_tool FROM project_files WHERE project_id = ?",
  ).all(projectId) as { id: string; relative_path: string; source_tool: ProjectFile["sourceTool"] }[];
  const trackedByRel = new Map<string, { id: string; sourceTool: ProjectFile["sourceTool"] }>();
  for (const row of trackedRows) {
    trackedByRel.set(row.relative_path, { id: row.id, sourceTool: row.source_tool });
  }

  const entries: ProjectFileEntry[] = [];
  let truncated = false;

  const DOTFILE_ALLOWLIST = new Set([".gitignore", ".env.example", ".prettierrc", ".eslintrc"]);

  const walk = (dir: string, depth: number): boolean => {
    if (depth > WALK_MAX_DEPTH) return true;
    let names: string[] = [];
    try { names = readdirSync(dir); } catch { return true; }
    for (const entry of names) {
      const full = join(dir, entry);
      let lstat;
      try { lstat = lstatSync(full); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (DEFAULT_SKIP_DIRS.has(entry)) continue;
        if (entry.startsWith(".")) continue;
        const cont = walk(full, depth + 1);
        if (!cont) return false;
      } else if (lstat.isFile()) {
        if (entry.startsWith(".") && !DOTFILE_ALLOWLIST.has(entry)) continue;
        if (lstat.size > 2 * 1024 * 1024) continue;
        const rel = pathRelative(project.cwd, full);
        if (rel.startsWith("..")) continue;
        const tracked = trackedByRel.get(rel);
        entries.push({
          relativePath: rel,
          language: extToLanguage(extname(full)) ?? null,
          sizeBytes: lstat.size,
          mtimeMs: lstat.mtimeMs,
          birthtimeMs: lstat.birthtimeMs,
          tracked: !!tracked,
          fileId: tracked?.id ?? null,
          sourceTool: tracked?.sourceTool ?? null,
        });
        if (entries.length >= WALK_MAX_FILES) {
          truncated = true;
          return false;
        }
      }
    }
    return true;
  };

  if (existsSync(project.cwd)) {
    walk(project.cwd, 0);
  }

  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { sensitivity: "base" }));
  return { entries, truncated };
}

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
