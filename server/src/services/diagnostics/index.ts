// Diagnostics subsystem factory. Lazily wires SQLite + state + emitter +
// redactor on first init() call. Outside-package consumers should reach
// these via `./producer.ts` (writers) and `./consumer.ts` (readers).
//
// Single-writer model: one Database instance, owned by the process. Tests
// pass an in-memory DB by constructing `createEmitter` directly.

import { Database } from "bun:sqlite";
import { join } from "node:path";
import { homedir } from "node:os";
import { applySchema } from "./store.js";
import { createDiagnosticsState, type DiagnosticsState } from "./state/index.js";
import { createEmitter, type Emitter } from "./emitter.js";
import { createRedactor, loadPolicy } from "./redactor.js";
import { readConfig, readTuning } from "./config.js";

const DEFAULT_PATH = process.env.BONOBO_DIAGNOSTICS_DB
  ?? join(process.env.USER_DATA_DIR ?? homedir(), ".bonobo", "diagnostics.db");

let _db: Database | null = null;
let _state: DiagnosticsState | null = null;
let _emit: Emitter | null = null;

export interface DiagnosticsHandle {
  db: Database;
  state: DiagnosticsState;
  emit: Emitter;
  shutdown: () => void;
}

export async function initDiagnostics(): Promise<DiagnosticsHandle> {
  if (_db && _state && _emit) {
    return { db: _db, state: _state, emit: _emit, shutdown };
  }

  const db = new Database(DEFAULT_PATH, { create: true });
  applySchema(db);
  const cfg = readConfig(db);
  const tuning = readTuning(process.env);

  const policyPath = process.env.BONOBO_DIAG_REDACTION_PATH
    ?? join(process.cwd(), "server/data/diagnostics-redaction.json");
  const policy = await loadPolicy(policyPath);
  const redact = createRedactor(policy);

  const state = createDiagnosticsState({
    db,
    ringCapacity: tuning.ringCapacity,
    dedupMs: tuning.dedupMs,
    fingerprintFlushMs: tuning.fingerprintFlushMs,
    statsWindow: tuning.statsWindow,
    rateLimit: tuning.rateLimit,
  });

  const emit = createEmitter({
    db, state, redact,
    level: cfg.diagnosticsLevel,
    queueMax: tuning.queueMax,
    sourceDefault: "backend",
  });

  _db = db; _state = state; _emit = emit;
  return { db, state, emit, shutdown };
}

export function shutdown(): void {
  _state?.shutdown();
  _db?.close();
  _db = null; _state = null; _emit = null;
}

export function getEmitter(): Emitter {
  if (!_emit) throw new Error("diagnostics not initialised");
  return _emit;
}
export function getState(): DiagnosticsState {
  if (!_state) throw new Error("diagnostics not initialised");
  return _state;
}
export function getDb(): Database {
  if (!_db) throw new Error("diagnostics not initialised");
  return _db;
}
