/**
 * Shared types + format helpers for the Diagnostics tab. Used by the
 * panel orchestrator, LogList, and LogRow so all three agree on the
 * level vocabulary, icon set, and copy-line shape.
 */
import {
  IconAlertOctagon,
  IconAlertTriangle,
  IconBug,
  IconInfoCircle,
} from "@tabler/icons-react";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  tag: string;
  msg: string;
  convId?: string;
}

export type CaptureState = "idle" | "live" | "paused";

export const ALL_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];
export const DEFAULT_LEVELS: LogLevel[] = ["info", "warn", "error"];
export const LEVEL_ABBR: Record<LogLevel, string> = {
  debug: "DBG",
  info: "INF",
  warn: "WRN",
  error: "ERR",
};
export const LEVEL_ICON: Record<LogLevel, typeof IconBug> = {
  debug: IconBug,
  info: IconInfoCircle,
  warn: IconAlertTriangle,
  error: IconAlertOctagon,
};

/** Cap for both the snapshot-prepopulate and the in-memory rolling buffer. */
export const MAX_RENDERED = 500;

export function formatTime(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  const s = d.getSeconds().toString().padStart(2, "0");
  const ms3 = d.getMilliseconds().toString().padStart(3, "0");
  return `${h}:${m}:${s}.${ms3}`;
}

/** "HH:MM:SS.mmm LEVEL [tag] convId msg" — terminal-friendly single line. */
export function formatCopyLine(e: LogEntry): string {
  const conv = e.convId ? ` ${e.convId}` : "";
  return `${formatTime(e.ts)} ${LEVEL_ABBR[e.level]} [${e.tag}]${conv} ${e.msg}`;
}

/** Stable field ordering for JSON copy so diffs are readable. */
export function formatCopyJson(e: LogEntry): string {
  const ordered: Record<string, unknown> = {
    id: e.id,
    ts: e.ts,
    level: e.level,
    tag: e.tag,
  };
  if (e.convId) ordered.convId = e.convId;
  ordered.msg = e.msg;
  return JSON.stringify(ordered, null, 2);
}
