/**
 * SQLite persistence for install pipeline runs. One row per invocation.
 * Status drives the state machine; other columns fill in as phases complete.
 *
 * Path mirrors speedTestDb (USER_DATA_DIR/install-runs.db) so all mutable
 * SQLite stores live in one place.
 */

import { Database } from "bun:sqlite";
import { join } from "path";
import { readFileSync } from "fs";
import { USER_DATA_DIR } from "../../../../config/paths.js";
import type { InstallRun, Candidate, Phase, Quality } from "../types.js";
import { TERMINAL_PHASES } from "../types.js";

const DB_PATH = join(USER_DATA_DIR, "install-runs.db");
const SCHEMA_PATH = new URL("./schema.sql", import.meta.url).pathname;

let _db: Database | null = null;

function applySchema(database: Database): void {
  const sql = readFileSync(SCHEMA_PATH, "utf8");
  database["exec"](sql);
}

function db(): Database {
  if (_db) return _db;
  _db = new Database(DB_PATH);
  _db["exec"]("PRAGMA journal_mode = WAL");
  applySchema(_db);
  return _db;
}

export function __setInstallRunsDbForTest(database: Database | null): void {
  if (database) applySchema(database);
  _db = database;
}

interface RawRow {
  id: string;
  created_at: number;
  updated_at: number;
  status: string;
  query: string;
  quality: string;
  ctx_target: number;
  candidate_repo: string | null;
  candidates_json: string | null;
  chosen_file: string | null;
  chosen_bytes: number | null;
  preset_id: string | null;
  speed_tps: number | null;
  tune_summary: string | null;
  failed_phase: string | null;
  error_message: string | null;
  error_stack: string | null;
  bytes_total: number | null;
  bytes_done: number | null;
}

function hydrate(row: RawRow): InstallRun {
  let candidates: Candidate[] | null = null;
  if (row.candidates_json) {
    try {
      candidates = JSON.parse(row.candidates_json) as Candidate[];
    } catch {
      candidates = null;
    }
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status as Phase,
    query: row.query,
    quality: row.quality as Quality,
    ctxTarget: row.ctx_target,
    candidateRepo: row.candidate_repo,
    candidates,
    chosenFile: row.chosen_file,
    chosenBytes: row.chosen_bytes,
    presetId: row.preset_id,
    speedTps: row.speed_tps,
    tuneSummary: row.tune_summary,
    failedPhase: row.failed_phase as Phase | null,
    errorMessage: row.error_message,
    errorStack: row.error_stack,
    bytesTotal: row.bytes_total,
    bytesDone: row.bytes_done,
  };
}

export interface CreateInstallRunInput {
  query: string;
  quality: Quality;
  ctxTarget: number;
}

export function createInstallRun(input: CreateInstallRunInput): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  db().run(
    `INSERT INTO install_runs (id, created_at, updated_at, status, query, quality, ctx_target)
     VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    [id, now, now, input.query, input.quality, input.ctxTarget],
  );
  return id;
}

export function getInstallRun(id: string): InstallRun | null {
  const row = db()
    .query<RawRow, [string]>(`SELECT * FROM install_runs WHERE id = ?`)
    .get(id);
  return row ? hydrate(row) : null;
}

export function listInstallRuns(limit = 50): InstallRun[] {
  return db()
    .query<RawRow, [number]>(
      `SELECT * FROM install_runs ORDER BY created_at DESC LIMIT ?`,
    )
    .all(limit)
    .map(hydrate);
}

export function listActiveInstallRuns(): InstallRun[] {
  const terminalList = [...TERMINAL_PHASES].map((p) => `'${p}'`).join(",");
  return db()
    .query<RawRow, []>(
      `SELECT * FROM install_runs WHERE status NOT IN (${terminalList}) ORDER BY created_at DESC`,
    )
    .all()
    .map(hydrate);
}

const COLUMN_MAP: Record<keyof InstallRun, string> = {
  id: "id",
  createdAt: "created_at",
  updatedAt: "updated_at",
  status: "status",
  query: "query",
  quality: "quality",
  ctxTarget: "ctx_target",
  candidateRepo: "candidate_repo",
  candidates: "candidates_json",
  chosenFile: "chosen_file",
  chosenBytes: "chosen_bytes",
  presetId: "preset_id",
  speedTps: "speed_tps",
  tuneSummary: "tune_summary",
  failedPhase: "failed_phase",
  errorMessage: "error_message",
  errorStack: "error_stack",
  bytesTotal: "bytes_total",
  bytesDone: "bytes_done",
};

export function patchInstallRun(id: string, patch: Partial<InstallRun>): void {
  const now = Date.now();
  const sets: string[] = ["updated_at = ?"];
  const vals: unknown[] = [now];
  for (const [field, value] of Object.entries(patch) as Array<[keyof InstallRun, unknown]>) {
    if (field === "id" || field === "createdAt" || field === "updatedAt") continue;
    const col = COLUMN_MAP[field];
    if (!col) continue;
    sets.push(`${col} = ?`);
    if (field === "candidates") {
      vals.push(value == null ? null : JSON.stringify(value));
    } else {
      vals.push(value as unknown);
    }
  }
  vals.push(id);
  db().run(`UPDATE install_runs SET ${sets.join(", ")} WHERE id = ?`, vals as never);
}
