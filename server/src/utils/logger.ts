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

export function createLogger(tag: string) {
  return {
    debug: (msg: string, convId?: string) => {
      if (shouldLog("debug")) console.debug(formatMessage("debug", tag, msg, convId));
    },
    info: (msg: string, convId?: string) => {
      if (shouldLog("info")) console.log(formatMessage("info", tag, msg, convId));
    },
    warn: (msg: string, convId?: string) => {
      if (shouldLog("warn")) console.warn(formatMessage("warn", tag, msg, convId));
    },
    error: (msg: string, convId?: string) => {
      if (shouldLog("error")) console.error(formatMessage("error", tag, msg, convId));
    },
  };
}
