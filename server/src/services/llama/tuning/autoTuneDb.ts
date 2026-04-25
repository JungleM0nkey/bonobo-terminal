/**
 * SQLite persistence for auto-tune sessions using bun:sqlite.
 *
 * Stores auto-tune results (suggestions, reasoning, summary, remote model)
 * so users can review past optimization sessions and track their tuning journey.
 */

import { Database } from "bun:sqlite";
import { join } from "path";
import { USER_DATA_DIR } from "../../../config/paths.js";
import { createLogger } from "../../../utils/logger.js";
import { createSqliteStore } from "../../stores/sqliteStore.js";

const log = createLogger("auto-tune-db");

const DB_PATH = join(USER_DATA_DIR, "auto-tune.db");

export interface AutoTuneSession {
  id: number;
  presetId: string;
  presetLabel: string;
  remoteModel: string;
  suggestions: Record<string, unknown>;
  reasoning: Record<string, string>;
  summary: string;
  currentConfig: Record<string, unknown>;
  applied: boolean;
  createdAt: string; // ISO 8601
}

interface RawRow {
  id: number;
  preset_id: string;
  preset_label: string;
  remote_model: string;
  suggestions: string;
  reasoning: string;
  summary: string;
  current_config: string;
  applied: number;
  created_at: string;
}

const store = createSqliteStore(DB_PATH, {
  currentVersion: 1,
  migrate(db: Database, _fromVersion: number) {
    db.run(`
      CREATE TABLE IF NOT EXISTS auto_tune_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        preset_id TEXT NOT NULL,
        preset_label TEXT NOT NULL,
        remote_model TEXT NOT NULL,
        suggestions TEXT NOT NULL DEFAULT '{}',
        reasoning TEXT NOT NULL DEFAULT '{}',
        summary TEXT NOT NULL DEFAULT '',
        current_config TEXT NOT NULL DEFAULT '{}',
        applied INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_ats_preset ON auto_tune_sessions(preset_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_ats_created ON auto_tune_sessions(created_at)");
    log.info("Created auto_tune_sessions table (v1)");
  },
});

const { getDb } = store;

function parseJson(raw: string, fallback: unknown = {}): unknown {
  try { return JSON.parse(raw); } catch { return fallback; }
}

function rowToSession(row: RawRow): AutoTuneSession {
  return {
    id: row.id,
    presetId: row.preset_id,
    presetLabel: row.preset_label,
    remoteModel: row.remote_model,
    suggestions: parseJson(row.suggestions) as Record<string, unknown>,
    reasoning: parseJson(row.reasoning) as Record<string, string>,
    summary: row.summary,
    currentConfig: parseJson(row.current_config) as Record<string, unknown>,
    applied: row.applied === 1,
    createdAt: row.created_at,
  };
}

/** Insert an auto-tune session and return the full record. */
export function insertAutoTuneSession(params: {
  presetId: string;
  presetLabel: string;
  remoteModel: string;
  suggestions: Record<string, unknown>;
  reasoning: Record<string, string>;
  summary: string;
  currentConfig: Record<string, unknown>;
}): AutoTuneSession {
  const database = getDb();
  const now = new Date().toISOString();

  database.run(
    `INSERT INTO auto_tune_sessions (preset_id, preset_label, remote_model,
       suggestions, reasoning, summary, current_config, applied, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [params.presetId, params.presetLabel, params.remoteModel,
     JSON.stringify(params.suggestions), JSON.stringify(params.reasoning),
     params.summary, JSON.stringify(params.currentConfig), now],
  );

  const row = database.query("SELECT * FROM auto_tune_sessions WHERE id = last_insert_rowid()").get() as RawRow;
  log.info(`Saved auto-tune session for ${params.presetId} (${params.remoteModel})`);
  return rowToSession(row);
}

/** Mark an auto-tune session as applied. */
export function markSessionApplied(sessionId: number): void {
  const database = getDb();
  database.run("UPDATE auto_tune_sessions SET applied = 1 WHERE id = ?", [sessionId]);
}

/** Get all auto-tune sessions for a preset, newest first. */
export function getAutoTuneSessions(presetId: string): AutoTuneSession[] {
  const database = getDb();
  const rows = database.query(
    "SELECT * FROM auto_tune_sessions WHERE preset_id = ? ORDER BY created_at DESC"
  ).all(presetId) as RawRow[];
  return rows.map(rowToSession);
}

/** Delete a single auto-tune session. */
export function deleteAutoTuneSession(id: number): boolean {
  const database = getDb();
  const result = database.run("DELETE FROM auto_tune_sessions WHERE id = ?", [id]);
  return result.changes > 0;
}

/** Close the database handle for graceful shutdown. */
export const closeAutoTuneDb = store.close;
