/**
 * Patches global `console.{log,info,warn,error,debug}` to also push lines
 * into the Diagnostics log ring. The original method is still called so
 * terminal output is preserved.
 *
 * Re-entry safety: `createLogger` wraps its own stdout writes in
 * `withRecordingDisabled`, so this hook silently skips logger-originated
 * writes. Raw `console.*` calls from third-party code (Bun, MCP clients,
 * util.inspect output, etc.) are captured under the `"console"` tag.
 *
 * The patch is intentionally idempotent: re-running `installConsoleCapture`
 * is a no-op once the marker is set.
 */

import { recordLog, withRecordingDisabled, type LogLevel } from "../services/logRing.js";

const PATCH_MARKER = Symbol.for("bonobo.consolePatched");

interface PatchedConsole {
  [PATCH_MARKER]?: true;
}

/** Coerce arbitrary `console.*` args into one string the same way Node does. */
function formatArgs(args: unknown[]): string {
  // Bun ships util.format; falling back to a poor-mans join is fine for
  // pathological hosts. We avoid `require("util")` to keep ESM-clean.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const util = (globalThis as any).Bun?.inspect ?? null;
  if (util) {
    return args
      .map((a) => (typeof a === "string" ? a : util(a, { colors: false })))
      .join(" ");
  }
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    })
    .join(" ");
}

export function installConsoleCapture(): void {
  const c = console as Console & PatchedConsole;
  if (c[PATCH_MARKER]) return;
  c[PATCH_MARKER] = true;

  const originals = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    debug: console.debug.bind(console),
  };

  function wrap(level: LogLevel, original: (...args: unknown[]) => void) {
    return (...args: unknown[]) => {
      // `recordLog` short-circuits during a `withRecordingDisabled` window,
      // so logger-originated writes don't double-record.
      recordLog({ level, tag: "console", msg: formatArgs(args) });
      withRecordingDisabled(() => original(...args));
    };
  }

  // `console.log` / `console.info` both surface at info level — Node treats
  // them as aliases on stdout. Keep the parity so the UI doesn't sprout an
  // extra "log" level just for one method.
  console.log = wrap("info", originals.log);
  console.info = wrap("info", originals.info);
  console.warn = wrap("warn", originals.warn);
  console.error = wrap("error", originals.error);
  console.debug = wrap("debug", originals.debug);
}
