/**
 * stalledRoundLog.ts
 *
 * Append-only NDJSON sink for rounds that stalled or hit a watchdog tier
 * (Phase E2 of the 2026-05-13 chat-stream-reliability roadmap). Rare,
 * worth investigating individually — keeping a separate log lets
 * aggregations skip grepping the main app log.
 *
 * Rotation is size-based with a single backup (`.1` suffix). Production
 * default lives at `server/data/diagnostics/stalled-rounds.ndjson` with a
 * 10 MB cap; tests pass explicit paths.
 *
 * The boot-wired singleton (`getStalledRoundLogger()`) is intentionally
 * lazy — most processes never log anything here.
 */

import { appendFileSync, mkdirSync, renameSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RoundTelemetry } from "../../telemetryCollector.js";

export interface StalledRoundContext {
  convId: string;
  requestId: string;
  presetId: string;
  remote: boolean;
  /** ISO-8601 timestamp. Defaults to `new Date().toISOString()` when omitted. */
  ts?: string;
}

export interface StalledRoundEntry extends StalledRoundContext {
  roundNumber: number;
  ttftMs: number | null;
  durationMs: number;
  finishReason: string;
  lastChunkMs: number | null;
  streamByteCount: number;
  sseEventCount: number;
  stallWarnCount: number;
  firstStallTier: "soft" | "hard" | null;
  gapsMs: number[];
  ts: string;
}

export interface StalledRoundLoggerOptions {
  filePath: string;
  /** Rotate to `${filePath}.1` once size exceeds this many bytes. */
  maxBytes: number;
  /** Optional fan-out into the diagnostics ingest (Phase E3). The NDJSON
   *  file remains the source of truth; this is belt-and-braces for live
   *  querying. */
  emit?: (entry: StalledRoundEntry) => void;
}

export interface StalledRoundLogger {
  record(round: RoundTelemetry, ctx: StalledRoundContext): void;
  /** True when the round meets the recording threshold (stalled OR any
   *  watchdog tier fired). Exposed so callers can short-circuit before
   *  building the context object. */
  shouldRecord(round: RoundTelemetry): boolean;
}

export function shouldRecordStalledRound(round: RoundTelemetry): boolean {
  if (round.finishReason === "stalled") return true;
  if ((round.stallWarnCount ?? 0) > 0) return true;
  return false;
}

export function createStalledRoundLogger(
  opts: StalledRoundLoggerOptions,
): StalledRoundLogger {
  return {
    shouldRecord: shouldRecordStalledRound,
    record(round, ctx) {
      const entry: StalledRoundEntry = {
        convId: ctx.convId,
        requestId: ctx.requestId,
        presetId: ctx.presetId,
        remote: ctx.remote,
        roundNumber: round.roundNumber,
        ttftMs: round.ttftMs,
        durationMs: round.durationMs,
        finishReason: round.finishReason,
        lastChunkMs: round.lastChunkMs ?? null,
        streamByteCount: round.streamByteCount ?? 0,
        sseEventCount: round.sseEventCount ?? 0,
        stallWarnCount: round.stallWarnCount ?? 0,
        firstStallTier: round.firstStallTier ?? null,
        gapsMs: round.gapsMs ?? [],
        ts: ctx.ts ?? new Date().toISOString(),
      };

      // Ensure parent dir exists (lazy mkdir to keep boot fast).
      mkdirSync(dirname(opts.filePath), { recursive: true });

      // Pre-write rotation check.
      if (existsSync(opts.filePath)) {
        try {
          const { size } = statSync(opts.filePath);
          if (size >= opts.maxBytes) {
            renameSync(opts.filePath, `${opts.filePath}.1`);
          }
        } catch {
          // best-effort; if rotate fails we still append below
        }
      }

      appendFileSync(opts.filePath, JSON.stringify(entry) + "\n");
      if (opts.emit) {
        try {
          opts.emit(entry);
        } catch {
          // diagnostics ingest is best-effort; don't let a broken sink
          // poison the round-loop telemetry path.
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Singleton wiring
// ---------------------------------------------------------------------------

const DEFAULT_LOG_PATH = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "../../../../data/diagnostics/stalled-rounds.ndjson");
})();
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per roadmap §E2

let singleton: StalledRoundLogger | null = null;
let emitBridge: ((entry: StalledRoundEntry) => void) | undefined;

/** Wire the diagnostics emitter — call from initDiagnosticsSubsystem() so
 *  every stalled round flows into the events table as `chat.round-stalled`.
 *  Safe to call zero or one times; subsequent calls are no-ops. */
export function attachStalledRoundEmitter(
  emit: (entry: StalledRoundEntry) => void,
): void {
  emitBridge = emit;
  // Reset the singleton so the next getStalledRoundLogger() picks up the bridge.
  singleton = null;
}

/** Lazy singleton. Tests should use `createStalledRoundLogger` with an
 *  explicit `filePath` instead of touching the singleton. */
export function getStalledRoundLogger(): StalledRoundLogger {
  if (!singleton) {
    singleton = createStalledRoundLogger({
      filePath: DEFAULT_LOG_PATH,
      maxBytes: DEFAULT_MAX_BYTES,
      emit: emitBridge,
    });
  }
  return singleton;
}
