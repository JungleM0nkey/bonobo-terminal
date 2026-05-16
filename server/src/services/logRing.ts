/**
 * logRing.ts
 *
 * In-memory bounded ring of recent log entries. Powers the Diagnostics tab's
 * Log Viewer — `/api/system/logs[/stream]`. Resets on process restart;
 * superseded by the spec'd SQLite-backed diagnostics subsystem when it lands
 * (`docs/superpowers/specs/2026-05-12-diagnostics-design.md`).
 *
 * Two write paths:
 *   - `createLogger(tag).{debug,info,warn,error}` calls `recordLog()` here
 *     in addition to writing to stdout/stderr.
 *   - The console patch in `bootstrap/installConsoleCapture.ts` records any
 *     raw `console.*` writes from third-party code that bypasses our logger.
 *
 * A `recordingDisabled` flag prevents double-capture when the logger's own
 * stdout write is intercepted by the patched console.
 */

import { EventEmitter } from "node:events";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  /** Monotonic per-process ID. SSE clients use this to detect dropped entries
   *  and to resume after a reconnect via `?sinceId=`. */
  id: number;
  ts: number;
  level: LogLevel;
  tag: string;
  msg: string;
  convId?: string;
}

export interface LogFilter {
  level?: LogLevel[];
  tag?: string[];
  convId?: string;
  /** Substring match against `msg` (case-insensitive). */
  q?: string;
  /** Only return entries with `id > sinceId`. Used by SSE resume. */
  sinceId?: number;
  /** Cap returned rows. Default 200, hard ceiling 1000 (= ring size). */
  limit?: number;
}

const MAX_LOG_ENTRIES = (() => {
  const raw = process.env.BONOBO_LOG_RING_SIZE;
  const n = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1000;
})();

const ring: LogEntry[] = [];
const knownTags = new Set<string>();
let nextId = 1;
let recordingDisabled = false;

export const logRingEvents = new EventEmitter();
// Each `entry` listener is one SSE subscriber. Bun's default `maxListeners`
// of 10 would warn on the 11th tab. Bump to a more generous ceiling.
logRingEvents.setMaxListeners(64);

/** Push a new entry into the ring and emit an `entry` event. No-op while
 *  re-entry is suppressed (used to break loops between the logger's stdout
 *  write and the console patch). */
export function recordLog(input: Omit<LogEntry, "id" | "ts"> & { ts?: number }): void {
  if (recordingDisabled) return;
  const entry: LogEntry = {
    id: nextId++,
    ts: input.ts ?? Date.now(),
    level: input.level,
    tag: input.tag,
    msg: input.msg,
    convId: input.convId,
  };
  ring.push(entry);
  knownTags.add(entry.tag);
  if (ring.length > MAX_LOG_ENTRIES) ring.shift();
  logRingEvents.emit("entry", entry);
}

/** Wrap a synchronous side-effect (typically the logger's own stdout write
 *  or the console-patch's call to the original console method) so any
 *  console.* re-entrant call inside it is NOT re-captured. */
export function withRecordingDisabled<T>(fn: () => T): T {
  const prev = recordingDisabled;
  recordingDisabled = true;
  try {
    return fn();
  } finally {
    recordingDisabled = prev;
  }
}

function matches(e: LogEntry, f: LogFilter): boolean {
  if (f.level && f.level.length > 0 && !f.level.includes(e.level)) return false;
  if (f.tag && f.tag.length > 0 && !f.tag.includes(e.tag)) return false;
  if (f.convId && e.convId !== f.convId) return false;
  if (f.sinceId !== undefined && e.id <= f.sinceId) return false;
  if (f.q && f.q.length > 0) {
    const q = f.q.toLowerCase();
    if (!e.msg.toLowerCase().includes(q)) return false;
  }
  return true;
}

/** Return up to `limit` entries (newest first) matching the filter.
 *  Order: most-recent first so the UI can render top-down without reversing. */
export function snapshotLogs(filter: LogFilter = {}): LogEntry[] {
  const limit = Math.min(filter.limit ?? 200, MAX_LOG_ENTRIES);
  const out: LogEntry[] = [];
  // Scan back-to-front so we stop as soon as we have `limit` matches.
  for (let i = ring.length - 1; i >= 0 && out.length < limit; i--) {
    if (matches(ring[i], filter)) out.push(ring[i]);
  }
  return out;
}

/** Drop every entry. Wired to `POST /api/system/logs/clear`. */
export function clearLogs(): { cleared: number } {
  const cleared = ring.length;
  ring.length = 0;
  knownTags.clear();
  return { cleared };
}

/** Distinct tags seen since boot. Used by the Log Viewer's tag-filter dropdown. */
export function getKnownTags(): string[] {
  return Array.from(knownTags).sort();
}

/** Test-only — expose the cap so tests don't have to duplicate env parsing. */
export function getRingCapacity(): number {
  return MAX_LOG_ENTRIES;
}

/** Current number of buffered entries. */
export function getRingCount(): number {
  return ring.length;
}

/** Monotonic id of the most recent entry, or null if the ring is empty. */
export function getMaxId(): number | null {
  return ring.length === 0 ? null : ring[ring.length - 1].id;
}
