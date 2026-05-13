// The single entry point for emitting diagnostic events. Pipeline:
//   redact → rate-limit → dedup → SQLite insert → queueMicrotask state updates
//
// Failure isolation (spec §3.1): every emit wraps the full pipeline in
// try/catch. On failure, `dropped` increments and the caller observes no
// exception — diagnostics MUST NOT crash the host process. A throttle
// (`ERROR_LOG_WINDOW_MS`) prevents a sustained failure from spamming stdout.
//
// Pipeline contract (spec §3.2): the function returns once the SQLite row
// is durable. liveTail/fingerprintIndex/toolStats updates run via
// `queueMicrotask` after return so the hot path pays only the insert cost.

import type { Database } from "bun:sqlite";
import type {
  DiagnosticEvent, DiagnosticsLevel, EventLevel, EventSource,
} from "../../types/diagnostics.js";
import type { DiagnosticsState } from "./state/index.js";
import type { Redactor } from "./redactor.js";
import { ulid } from "./utils/ulid.js";
import { fingerprint as makeFingerprint } from "./utils/fingerprint.js";
import { shouldCapture } from "./kinds.js";
import { insertEvent, updateDedupOnExistingRow } from "./store.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("diagnostics");

export interface EmitInput {
  kind: string;
  level: EventLevel;
  attrs: Record<string, unknown>;
  conversationId?: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  durationMs?: number;
  source?: EventSource;
}

export interface EmitterOptions {
  db: Database;
  state: DiagnosticsState;
  redact: Redactor;
  level: DiagnosticsLevel;
  queueMax: number;
  sourceDefault: EventSource;
  now?: () => number;
}

export interface Emitter {
  (input: EmitInput): void;
  dropped(): number;
  droppedBackpressure(): number;
  resetCounters(): void;
}

const ERROR_LOG_WINDOW_MS = 60_000;

export function createEmitter(opts: EmitterOptions): Emitter {
  const now = opts.now ?? (() => Date.now());
  let dropped = 0;
  let droppedBackpressure = 0;
  const lastLoggedAt = new Map<string, number>();
  // Synchronous fingerprint→eventId map so a same-tick repeat can find the
  // prior row id before queueMicrotask state updates have fired. Pruned by
  // the dedup window sweep below — entries are only useful while the
  // window says "this is still a duplicate".
  const fpToId = new Map<string, string>();

  function logFailureThrottled(klass: string, err: unknown): void {
    const t = now();
    const last = lastLoggedAt.get(klass) ?? 0;
    if (t - last < ERROR_LOG_WINDOW_MS) return;
    lastLoggedAt.set(klass, t);
    log.warn(`pipeline failure (${klass}): ${(err as Error).message}`);
  }

  function emit(input: EmitInput): void {
    try {
      if (!shouldCapture(input.kind, opts.level)) return;

      const source = input.source ?? opts.sourceDefault;
      const ts = now();

      if (!opts.state.rateLimiter.allow(`${source}:${input.kind}`, ts)) {
        droppedBackpressure += 1;
        return;
      }

      const redactedAttrs = opts.redact(input.attrs);
      const fp = makeFingerprint({ kind: input.kind, attrs: redactedAttrs });

      const dedup = opts.state.dedupWindow.observe(fp, ts);
      if (dedup.action === "update") {
        // Update existing row in-place rather than inserting a near-duplicate.
        // Use the sync fpToId map (the ring update is microtasked and may
        // not have fired yet for a same-tick repeat).
        const existingId = fpToId.get(fp);
        if (existingId) {
          updateDedupOnExistingRow(opts.db, existingId, ts);
          const existing = opts.state.liveTailRing.backfill().find((e) => e.id === existingId);
          if (existing) opts.state.liveTailRing.upsert({ ...existing, ts });
        }
        return;
      }

      const event: DiagnosticEvent & { fingerprint?: string } = {
        id: ulid(ts),
        ts,
        kind: input.kind,
        level: input.level,
        source,
        traceId: input.traceId,
        spanId: input.spanId,
        parentSpanId: input.parentSpanId,
        conversationId: input.conversationId,
        durationMs: input.durationMs,
        attrs: redactedAttrs,
        schemaVersion: 1,
        fingerprint: fp,
      };

      insertEvent(opts.db, event);
      fpToId.set(fp, event.id);
      queueMicrotask(() => {
        try {
          opts.state.liveTailRing.push(event);
          opts.state.fingerprintIndex.observe(
            { fingerprint: fp, kind: input.kind, level: input.level, sampleEventId: event.id },
            ts,
          );
          if (input.kind === "tool.call" && typeof input.durationMs === "number") {
            const name = (input.attrs.name as string) ?? "unknown";
            opts.state.toolStatsWindow.record(name, input.durationMs);
          }
        } catch (err) {
          logFailureThrottled("post-insert", err);
        }
      });
    } catch (err) {
      dropped += 1;
      logFailureThrottled("emit", err);
    }
  }

  return Object.assign(emit, {
    dropped: () => dropped,
    droppedBackpressure: () => droppedBackpressure,
    resetCounters() { dropped = 0; droppedBackpressure = 0; },
  });
}
