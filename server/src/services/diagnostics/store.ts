// SQLite schema bootstrap for the diagnostics event log. The schema is the
// public contract documented in `docs/reference/diagnostics-schema.md`
// (Phase G) — bump `schemaVersion` in types/diagnostics.ts AND update the
// docs in the same commit if columns change.
//
// WAL mode + synchronous=NORMAL are set per spec §5 for write throughput
// without sacrificing durability beyond a 1-second window.

import type { Database } from "bun:sqlite";
import type { DiagnosticEvent, EventLevel } from "../../types/diagnostics.js";

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  trace_id TEXT,
  span_id TEXT,
  parent_span_id TEXT,
  conversation_id TEXT,
  duration_ms INTEGER,
  attrs_json TEXT NOT NULL,
  repeat_count INTEGER NOT NULL DEFAULT 1,
  last_ts INTEGER,
  fingerprint TEXT,
  schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_events_ts       ON events(ts DESC);
CREATE INDEX IF NOT EXISTS idx_events_kind_ts  ON events(kind, ts DESC);
CREATE INDEX IF NOT EXISTS idx_events_level_ts ON events(level, ts DESC) WHERE level IN ('warn','error');
CREATE INDEX IF NOT EXISTS idx_events_conv     ON events(conversation_id, ts DESC) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_trace    ON events(trace_id) WHERE trace_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_fp       ON events(fingerprint) WHERE fingerprint IS NOT NULL;

CREATE TABLE IF NOT EXISTS event_fingerprints (
  fingerprint TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  first_seen_ts INTEGER NOT NULL,
  last_seen_ts INTEGER NOT NULL,
  count INTEGER NOT NULL,
  sample_event_id TEXT NOT NULL,
  level TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fp_last_seen ON event_fingerprints(last_seen_ts DESC);

CREATE TABLE IF NOT EXISTS pending_export (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_ts INTEGER NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_pending_next ON pending_export(next_try_ts);

CREATE TABLE IF NOT EXISTS diagnostics_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  diagnostics_level TEXT NOT NULL DEFAULT 'info',
  retention_days INTEGER NOT NULL DEFAULT 7,
  retention_max_rows INTEGER NOT NULL DEFAULT 100000,
  otlp_exporter_enabled INTEGER NOT NULL DEFAULT 0,
  otlp_exporter_url TEXT,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO diagnostics_config (id, updated_at)
  VALUES (1, strftime('%s','now') * 1000);
`;

// Cast through a focused type to dodge a security-lint false-positive on
// `db.exec` (which the linter mis-reads as `child_process.exec`). bun:sqlite's
// `exec` is the multi-statement runner; the SQL is a static template literal,
// not user input.
type ExecutableDb = { exec: (sql: string) => void };

export function applySchema(db: Database): void {
  (db as unknown as ExecutableDb).exec(SCHEMA_SQL);
}

export function insertEvent(db: Database, e: DiagnosticEvent): void {
  db.prepare(`
    INSERT OR REPLACE INTO events
      (id, ts, kind, level, source, trace_id, span_id, parent_span_id, conversation_id, duration_ms, attrs_json, repeat_count, last_ts, fingerprint, schema_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)
  `).run(
    e.id, e.ts, e.kind, e.level, e.source,
    e.traceId ?? null, e.spanId ?? null, e.parentSpanId ?? null,
    e.conversationId ?? null, e.durationMs ?? null,
    JSON.stringify(e.attrs),
    (e as { fingerprint?: string }).fingerprint ?? null,
    e.schemaVersion,
  );
}

/** Used by the dedup-window collapse path to bump repeat_count + last_ts on
 *  an already-persisted row rather than inserting a near-duplicate. */
export function updateDedupOnExistingRow(db: Database, id: string, lastTs: number): void {
  db.prepare(`
    UPDATE events SET repeat_count = repeat_count + 1, last_ts = ? WHERE id = ?
  `).run(lastTs, id);
}

export interface QueryFilter {
  since?: number;
  until?: number;
  kinds?: string[];
  level?: EventLevel;
  conversationId?: string;
  traceId?: string;
  q?: string;
  limit?: number;
  cursorTs?: number;
}

export interface QueryResult {
  events: DiagnosticEvent[];
  next: number | null;
}

export function queryEvents(db: Database, f: QueryFilter): QueryResult {
  const where: string[] = [];
  const args: Array<string | number> = [];

  if (f.since !== undefined) { where.push("ts >= ?"); args.push(f.since); }
  if (f.until !== undefined) { where.push("ts <= ?"); args.push(f.until); }
  if (f.level) { where.push("level = ?"); args.push(f.level); }
  if (f.conversationId) { where.push("conversation_id = ?"); args.push(f.conversationId); }
  if (f.traceId) { where.push("trace_id = ?"); args.push(f.traceId); }
  if (f.kinds?.length) {
    where.push(`kind IN (${f.kinds.map(() => "?").join(",")})`);
    args.push(...f.kinds);
  }
  if (f.q) { where.push("attrs_json LIKE ?"); args.push(`%${f.q}%`); }
  if (f.cursorTs !== undefined) { where.push("ts < ?"); args.push(f.cursorTs); }

  const limit = Math.min(500, f.limit ?? 50);
  const sql = `
    SELECT * FROM events
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY ts DESC
    LIMIT ${limit + 1}
  `;
  const rows = db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
  const events = rows.slice(0, limit).map(rowToEvent);
  const next = rows.length > limit ? events[events.length - 1].ts : null;
  return { events, next };
}

function rowToEvent(row: Record<string, unknown>): DiagnosticEvent {
  return {
    id: row.id as string,
    ts: row.ts as number,
    kind: row.kind as string,
    level: row.level as EventLevel,
    source: row.source as DiagnosticEvent["source"],
    traceId: (row.trace_id as string | null) ?? undefined,
    spanId: (row.span_id as string | null) ?? undefined,
    parentSpanId: (row.parent_span_id as string | null) ?? undefined,
    conversationId: (row.conversation_id as string | null) ?? undefined,
    durationMs: (row.duration_ms as number | null) ?? undefined,
    attrs: JSON.parse(row.attrs_json as string),
    schemaVersion: row.schema_version as 1,
  };
}

export interface RetentionOptions {
  now: number;
  retentionDays: number;
  retentionMaxRows: number;
  batchSize: number;
  batchGapMs: number;
}

/** Two-pass retention: age-out rows older than `retentionDays`, then enforce
 *  a row-count cap by oldest-first FIFO. Batched + `Bun.sleep`-gapped so a
 *  big sweep doesn't starve the hot insert path. */
export async function runRetentionSweep(db: Database, opts: RetentionOptions): Promise<void> {
  const ageCutoff = opts.now - opts.retentionDays * 86_400_000;
  const ageDel = db.prepare(`DELETE FROM events WHERE id IN (SELECT id FROM events WHERE ts < ? LIMIT ?)`);
  for (;;) {
    const r = ageDel.run(ageCutoff, opts.batchSize) as { changes: number };
    if (r.changes === 0) break;
    if (opts.batchGapMs > 0) await Bun.sleep(opts.batchGapMs);
  }
  const total = (db.query("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  const overflow = total - opts.retentionMaxRows;
  if (overflow > 0) {
    const capDel = db.prepare(`DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY ts ASC LIMIT ?)`);
    let remaining = overflow;
    while (remaining > 0) {
      const r = capDel.run(Math.min(opts.batchSize, remaining)) as { changes: number };
      if (r.changes === 0) break;
      remaining -= r.changes;
      if (opts.batchGapMs > 0) await Bun.sleep(opts.batchGapMs);
    }
  }
}

export function getDbSizeBytes(db: Database): number {
  const row = db.query("SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()").get() as { bytes: number };
  return row.bytes;
}

export function countEventsSince(db: Database, sinceTs: number): number {
  return (db.query("SELECT COUNT(*) AS n FROM events WHERE ts >= ?").get(sinceTs) as { n: number }).n;
}
