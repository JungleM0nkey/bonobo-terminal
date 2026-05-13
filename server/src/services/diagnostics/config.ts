// Two-tier config:
//   1. Persistent (SQLite `diagnostics_config` row): user-tunable knobs that
//      survive restart — `diagnosticsLevel`, retention, OTLP exporter.
//   2. Tuning (env-only): performance dials operators rarely touch — ring
//      size, dedup window, flush cadence, rate-limit, queue max.
//
// Tuning defaults are documented inline; env keys all share the
// `BONOBO_DIAG_` prefix so they cluster in process listings.

import type { Database } from "bun:sqlite";
import type { DiagnosticsConfig, DiagnosticsLevel } from "../../types/diagnostics.js";

export function readConfig(db: Database): DiagnosticsConfig {
  const row = db.query("SELECT * FROM diagnostics_config WHERE id = 1").get() as Record<string, unknown>;
  return {
    diagnosticsLevel: row.diagnostics_level as DiagnosticsLevel,
    retentionDays: row.retention_days as number,
    retentionMaxRows: row.retention_max_rows as number,
    otlpExporterEnabled: Boolean(row.otlp_exporter_enabled),
    otlpExporterUrl: (row.otlp_exporter_url as string | null) ?? null,
  };
}

export function writeConfig(db: Database, patch: Partial<DiagnosticsConfig>): void {
  const cur = readConfig(db);
  const next = { ...cur, ...patch };
  db.prepare(`
    UPDATE diagnostics_config SET
      diagnostics_level = ?, retention_days = ?, retention_max_rows = ?,
      otlp_exporter_enabled = ?, otlp_exporter_url = ?, updated_at = ?
    WHERE id = 1
  `).run(
    next.diagnosticsLevel, next.retentionDays, next.retentionMaxRows,
    next.otlpExporterEnabled ? 1 : 0, next.otlpExporterUrl,
    Date.now(),
  );
}

export interface DiagnosticsTuning {
  ringCapacity: number;
  dedupMs: number;
  fingerprintFlushMs: number;
  statsWindow: number;
  rateLimit: { ratePerSec: number; burst: number };
  queueMax: number;
  sweepBatch: number;
  sweepMs: number;
}

function num(env: Record<string, string | undefined>, key: string, fallback: number): number {
  const v = env[key];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function readTuning(env: Record<string, string | undefined>): DiagnosticsTuning {
  let rateLimit = { ratePerSec: 50, burst: 200 };
  if (env.BONOBO_DIAG_RATE_LIMIT) {
    const [r, b] = env.BONOBO_DIAG_RATE_LIMIT.split(",").map(Number);
    if (Number.isFinite(r) && Number.isFinite(b)) rateLimit = { ratePerSec: r, burst: b };
  }
  return {
    ringCapacity:        num(env, "BONOBO_DIAG_RING_SIZE",  1000),
    dedupMs:             num(env, "BONOBO_DIAG_DEDUP_MS",   1000),
    fingerprintFlushMs:  num(env, "BONOBO_DIAG_FP_FLUSH_MS", 30000),
    statsWindow:         num(env, "BONOBO_DIAG_STATS_N",     100),
    rateLimit,
    queueMax:            num(env, "BONOBO_DIAG_QUEUE_MAX",   5000),
    sweepBatch:          num(env, "BONOBO_DIAG_SWEEP_BATCH", 1000),
    sweepMs:             num(env, "BONOBO_DIAG_SWEEP_MS",    300000),
  };
}
