// Composes all state modules and owns their lifecycle. The emitter receives
// a `DiagnosticsState` and routes per-call writes into the right primitive;
// this module's only job is wiring and the periodic sweep/flush timers.
//
// `.unref()` keeps the timers from holding the Bun process open during
// shutdown — operational sweeps shouldn't delay SIGTERM.

import type { Database } from "bun:sqlite";
import { createLiveTailRing, type LiveTailRing } from "./liveTailRing.js";
import { createDedupWindow, type DedupWindow } from "./dedupWindow.js";
import { createFingerprintIndex, type FingerprintIndex } from "./fingerprintIndex.js";
import { createInFlightRegistry, type InFlightRegistry } from "./inFlightRegistry.js";
import { createToolStatsWindow, type ToolStatsWindow } from "./toolStatsWindow.js";
import { createRateLimiter, type RateLimiter } from "./rateLimiter.js";

export interface DiagnosticsStateOptions {
  db: Database;
  ringCapacity: number;
  dedupMs: number;
  fingerprintFlushMs: number;
  statsWindow: number;
  rateLimit: { ratePerSec: number; burst: number };
}

export interface DiagnosticsState {
  liveTailRing: LiveTailRing;
  dedupWindow: DedupWindow;
  fingerprintIndex: FingerprintIndex;
  inFlightRegistry: InFlightRegistry;
  toolStatsWindow: ToolStatsWindow;
  rateLimiter: RateLimiter;
  shutdown(): void;
}

export function createDiagnosticsState(opts: DiagnosticsStateOptions): DiagnosticsState {
  const liveTailRing = createLiveTailRing(opts.ringCapacity);
  const dedupWindow = createDedupWindow({ windowMs: opts.dedupMs });
  const fingerprintIndex = createFingerprintIndex();
  const inFlightRegistry = createInFlightRegistry();
  const toolStatsWindow = createToolStatsWindow({ windowSize: opts.statsWindow });
  const rateLimiter = createRateLimiter(opts.rateLimit);

  const sweepHandle = setInterval(() => dedupWindow.sweep(Date.now()), 1000);
  const flushHandle = setInterval(() => fingerprintIndex.flush(opts.db), opts.fingerprintFlushMs);

  (sweepHandle as { unref?: () => void }).unref?.();
  (flushHandle as { unref?: () => void }).unref?.();

  return {
    liveTailRing, dedupWindow, fingerprintIndex,
    inFlightRegistry, toolStatsWindow, rateLimiter,
    shutdown() {
      clearInterval(sweepHandle);
      clearInterval(flushHandle);
      fingerprintIndex.flush(opts.db);
    },
  };
}
