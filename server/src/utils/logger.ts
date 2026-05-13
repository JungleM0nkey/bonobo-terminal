import { recordLog, withRecordingDisabled } from "../services/logRing.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const _rawLevel = process.env.LOG_LEVEL?.toLowerCase();
const LOG_LEVEL: LogLevel = _rawLevel && _rawLevel in LEVEL_ORDER ? (_rawLevel as LogLevel) : "info";
const LOG_FORMAT = process.env.LOG_FORMAT || "text";

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[LOG_LEVEL];
}

function formatMessage(level: LogLevel, tag: string, msg: string, convId?: string): string {
  if (LOG_FORMAT === "json") {
    return JSON.stringify({
      ts: new Date().toISOString(),
      level,
      tag,
      msg,
      ...(convId && { convId }),
    });
  }
  const prefix = convId ? `[${tag}:${convId}]` : `[${tag}]`;
  return `${prefix} ${msg}`;
}

/** Push to the in-memory ring (always — independent of LOG_LEVEL) and write
 *  to stdout/stderr (gated by LOG_LEVEL). The ring always captures so the
 *  Diagnostics tab can show `debug` entries even when the operator runs at
 *  `LOG_LEVEL=info`. The stdout-write side is suppressed inside
 *  `withRecordingDisabled` so the console-patch hook ignores it. */
function emit(level: LogLevel, tag: string, msg: string, convId?: string) {
  recordLog({ level, tag, msg, convId });
  if (!shouldLog(level)) return;
  withRecordingDisabled(() => {
    const formatted = formatMessage(level, tag, msg, convId);
    switch (level) {
      case "debug": console.debug(formatted); break;
      case "info":  console.log(formatted); break;
      case "warn":  console.warn(formatted); break;
      case "error": console.error(formatted); break;
    }
  });
}

export function createLogger(tag: string) {
  return {
    debug: (msg: string, convId?: string) => emit("debug", tag, msg, convId),
    info:  (msg: string, convId?: string) => emit("info", tag, msg, convId),
    warn:  (msg: string, convId?: string) => emit("warn", tag, msg, convId),
    error: (msg: string, convId?: string) => emit("error", tag, msg, convId),
  };
}
