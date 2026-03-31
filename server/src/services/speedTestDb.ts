/**
 * SQLite persistence for speed test results using bun:sqlite.
 *
 * Stores per-preset speed test history with config snapshots captured
 * at test time, so users can correlate tuning changes with speed changes.
 * Results persist across model reloads and server restarts.
 */

import { Database } from "bun:sqlite";
import { join } from "path";
import { createLogger } from "../utils/logger.js";

const log = createLogger("speed-test-db");

const DB_PATH = join(process.env.HOME ?? "/tmp", ".bonobo-terminal", "speed-tests.db");

/** Fields captured in the config snapshot at test time. */
export interface ConfigSnapshot {
  gpuLayers?: number;
  autoFit?: boolean;
  fitMargin?: number;
  cpuMoe?: boolean;
  contextSize?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  cacheRam?: number;
  threads?: number;
  parallelSlots?: number;
  flashAttention?: boolean;
  specType?: string;
  specNgramSizeN?: number;
  draftMin?: number;
  draftMax?: number;
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
}

export interface SpeedTestRecord {
  id: number;
  presetId: string;
  presetLabel: string;
  tokensPerSecond: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
  configSnapshot: ConfigSnapshot;
  createdAt: string; // ISO 8601
}

/** Raw row shape from SQLite before JSON parsing. */
interface RawRow {
  id: number;
  preset_id: string;
  preset_label: string;
  tokens_per_second: number;
  ttft_ms: number;
  completion_tokens: number;
  prompt_tokens: number;
  total_ms: number;
  config_snapshot: string;
  created_at: string;
}

let db: Database | null = null;

function getDb(): Database {
  if (db) return db;

  const dir = join(process.env.HOME ?? "/tmp", ".bonobo-terminal");
  try {
    Bun.spawnSync({ cmd: ["mkdir", "-p", dir] });
  } catch { /* may already exist */ }

  db = new Database(DB_PATH);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=NORMAL");

  const version = db.query("PRAGMA user_version").get() as { user_version: number };

  if (version.user_version < 1) {
    db.run(`
      CREATE TABLE IF NOT EXISTS speed_tests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        preset_id TEXT NOT NULL,
        preset_label TEXT NOT NULL,
        tokens_per_second INTEGER NOT NULL,
        ttft_ms INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        total_ms INTEGER NOT NULL,
        config_snapshot TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_st_preset ON speed_tests(preset_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_st_created ON speed_tests(created_at)");
    db.run("PRAGMA user_version = 1");
    log.info("Created speed_tests table (v1)");
  }

  return db;
}

function rowToRecord(row: RawRow): SpeedTestRecord {
  let configSnapshot: ConfigSnapshot = {};
  try { configSnapshot = JSON.parse(row.config_snapshot); } catch { /* fallback empty */ }
  return {
    id: row.id,
    presetId: row.preset_id,
    presetLabel: row.preset_label,
    tokensPerSecond: row.tokens_per_second,
    ttftMs: row.ttft_ms,
    completionTokens: row.completion_tokens,
    promptTokens: row.prompt_tokens,
    totalMs: row.total_ms,
    configSnapshot,
    createdAt: row.created_at,
  };
}

/** Insert a speed test result and return the full record. */
export function insertSpeedTest(params: {
  presetId: string;
  presetLabel: string;
  tokensPerSecond: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
  configSnapshot: ConfigSnapshot;
}): SpeedTestRecord {
  const database = getDb();
  const now = new Date().toISOString();
  const snapshotJson = JSON.stringify(params.configSnapshot);

  database.run(
    `INSERT INTO speed_tests (preset_id, preset_label, tokens_per_second, ttft_ms,
       completion_tokens, prompt_tokens, total_ms, config_snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [params.presetId, params.presetLabel, params.tokensPerSecond, params.ttftMs,
     params.completionTokens, params.promptTokens, params.totalMs, snapshotJson, now],
  );

  const row = database.query("SELECT * FROM speed_tests WHERE id = last_insert_rowid()").get() as RawRow;
  log.info(`Saved speed test for ${params.presetId}: ${params.tokensPerSecond} t/s`);
  return rowToRecord(row);
}

/** Get all speed test results for a preset, newest first. */
export function getSpeedTests(presetId: string): SpeedTestRecord[] {
  const database = getDb();
  const rows = database.query(
    "SELECT * FROM speed_tests WHERE preset_id = ? ORDER BY created_at DESC"
  ).all(presetId) as RawRow[];
  return rows.map(rowToRecord);
}

/** Get the latest speed for each preset (for card display). */
export function getLatestSpeeds(): Record<string, number> {
  const database = getDb();
  const rows = database.query(`
    SELECT preset_id, tokens_per_second FROM speed_tests
    WHERE id IN (SELECT MAX(id) FROM speed_tests GROUP BY preset_id)
  `).all() as { preset_id: string; tokens_per_second: number }[];

  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.preset_id] = row.tokens_per_second;
  }
  return map;
}

/** Delete a single speed test record. */
export function deleteSpeedTest(id: number): boolean {
  const database = getDb();
  const result = database.run("DELETE FROM speed_tests WHERE id = ?", [id]);
  return result.changes > 0;
}

/** Close the database handle for graceful shutdown. */
export function closeSpeedTestDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
