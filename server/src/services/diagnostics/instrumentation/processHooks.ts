// Top-level error hooks. Registers `uncaughtException` + `unhandledRejection`
// once at boot (after initDiagnostics resolves) and emits a single
// `process.uncaught` diagnostic event per handler invocation.
//
// We do NOT exit on these — Bun's default behavior already differs from
// Node (Bun keeps the process alive after uncaughtException unless the
// listener rethrows). For the diagnostics subsystem, the contract is
// "observe and record, never crash the host", so the listener swallows
// any emitter failure.
//
// Tests exercise `buildProcessHookHandlers()` (the pure shape builder)
// directly; `registerProcessHooks()` itself has no return value and is
// covered by the A26 end-to-end integration.

import type { EmitInput } from "../emitter.js";
import { getEmitter } from "../index.js";

export interface ProcessHookHandlers {
  handleException(err: unknown): EmitInput;
  handleRejection(reason: unknown): EmitInput;
}

function describeError(err: unknown): { errorMessage: string; stack?: string } {
  if (err instanceof Error) return { errorMessage: err.message, stack: err.stack };
  return { errorMessage: String(err) };
}

export function buildProcessHookHandlers(): ProcessHookHandlers {
  return {
    handleException(err) {
      const d = describeError(err);
      return {
        kind: "process.uncaught",
        level: "error",
        attrs: { type: "exception", ...d },
      };
    },
    handleRejection(reason) {
      const d = describeError(reason);
      return {
        kind: "process.uncaught",
        level: "error",
        attrs: { type: "rejection", ...d },
      };
    },
  };
}

/**
 * Register top-level error listeners. Call once from bootstrap AFTER
 * initDiagnostics() has resolved (so getEmitter() is callable).
 */
export function registerProcessHooks(): void {
  const h = buildProcessHookHandlers();
  process.on("uncaughtException", (err) => {
    try {
      getEmitter()(h.handleException(err));
    } catch {
      // Diagnostics subsystem may be torn down or never initialised.
      // Never propagate failures from this handler.
    }
  });
  process.on("unhandledRejection", (reason) => {
    try {
      getEmitter()(h.handleRejection(reason));
    } catch {
      // See above.
    }
  });
}
