/**
 * State machine driver for install runs.
 *
 * Public surface:
 *   - startPipeline(runId)   → runs phases until done/failed/cancelled/halt
 *   - cancelPipeline(runId)  → fires AbortSignal; phase honors at next safe point
 *   - resumeOrphans()        → on boot, re-drive any non-terminal rows
 *
 * Test seams:
 *   - __setPhaseRegistryForTest(reg)   → swap real phases
 *   - __resetPhaseRegistryForTest()    → restore defaults
 */

import { createLogger } from "../../../utils/logger.js";
import {
  getInstallRun,
  patchInstallRun,
  listActiveInstallRuns,
} from "./store/installRunsDb.js";
import type { InstallRun, Phase, PhaseResult, PipelineCtx } from "./types.js";
import { TERMINAL_PHASES } from "./types.js";
import { installPipelineEvents } from "./events.js";

const log = createLogger("install-pipeline");

type PhaseFn = (ctx: PipelineCtx, signal: AbortSignal) => Promise<PhaseResult>;

const PHASE_ORDER: Exclude<
  Phase,
  "pending" | "done" | "failed" | "cancelled" | "awaiting_clarification"
>[] = ["resolving", "selecting", "downloading", "benching", "tuning", "activating"];

const defaultRegistry: Partial<Record<Phase, PhaseFn>> = {};
let activeRegistry: Partial<Record<Phase, PhaseFn>> = defaultRegistry;

export function registerPhase(phase: Phase, fn: PhaseFn): void {
  defaultRegistry[phase] = fn;
}

export function __setPhaseRegistryForTest(reg: Partial<Record<Phase, PhaseFn>>): void {
  activeRegistry = reg;
}

export function __resetPhaseRegistryForTest(): void {
  activeRegistry = defaultRegistry;
}

const controllers = new Map<string, AbortController>();

function makeCtx(run: InstallRun): PipelineCtx {
  return {
    run,
    patch: async (delta) => {
      patchInstallRun(run.id, delta);
      Object.assign(run, getInstallRun(run.id)!);
      if (delta.bytesDone != null && delta.bytesTotal != null) {
        installPipelineEvents.emitEvent({
          type: "progress",
          runId: run.id,
          bytesDone: delta.bytesDone,
          bytesTotal: delta.bytesTotal,
        });
      }
    },
  };
}

function emitPhase(runId: string, phase: Phase): void {
  installPipelineEvents.emitEvent({ type: "phase", runId, phase });
}

export async function startPipeline(runId: string): Promise<void> {
  const initial = getInstallRun(runId);
  if (!initial) {
    log.warn(`startPipeline: run ${runId} not found`);
    return;
  }
  if (TERMINAL_PHASES.has(initial.status)) {
    log.warn(`startPipeline: run ${runId} already terminal (${initial.status})`);
    return;
  }

  const controller = new AbortController();
  controllers.set(runId, controller);

  const startAt = initial.status === "pending" ? "resolving" : initial.status;
  const startIndex = PHASE_ORDER.indexOf(startAt as never);
  if (startIndex === -1) {
    log.warn(`startPipeline: unrecognized resume point ${startAt} for run ${runId}`);
    controllers.delete(runId);
    return;
  }

  const run = { ...initial };
  const ctx = makeCtx(run);

  try {
    for (let i = startIndex; i < PHASE_ORDER.length; i++) {
      const phase = PHASE_ORDER[i];

      if (controller.signal.aborted) {
        await ctx.patch({ status: "cancelled" });
        emitPhase(runId, "cancelled");
        return;
      }

      await ctx.patch({ status: phase });
      emitPhase(runId, phase);

      const fn = activeRegistry[phase];
      if (!fn) {
        await ctx.patch({
          status: "failed",
          failedPhase: phase,
          errorMessage: `Phase "${phase}" has no registered handler`,
        });
        emitPhase(runId, "failed");
        return;
      }

      let result: PhaseResult;
      try {
        result = await fn(ctx, controller.signal);
      } catch (err) {
        const e = err as Error;
        if (e.name === "AbortError" || controller.signal.aborted) {
          await ctx.patch({ status: "cancelled" });
          emitPhase(runId, "cancelled");
          return;
        }
        await ctx.patch({
          status: "failed",
          failedPhase: phase,
          errorMessage: e.message,
          errorStack: e.stack ?? null,
        });
        emitPhase(runId, "failed");
        return;
      }

      if (result.patch) await ctx.patch(result.patch);

      if (result.kind === "advance") continue;
      if (result.kind === "halt") {
        const status: Phase =
          result.reason === "cancelled" ? "cancelled" : "awaiting_clarification";
        await ctx.patch({ status });
        emitPhase(runId, status);
        return;
      }
      if (result.kind === "fail") {
        await ctx.patch({
          status: "failed",
          failedPhase: phase,
          errorMessage: result.error.message,
          errorStack: result.error.stack ?? null,
        });
        emitPhase(runId, "failed");
        return;
      }
    }

    await ctx.patch({ status: "done" });
    emitPhase(runId, "done");
    installPipelineEvents.emitEvent({
      type: "done",
      runId,
      presetId: run.presetId ?? "",
      tps: run.speedTps ?? 0,
    });
  } finally {
    controllers.delete(runId);
  }
}

export function cancelPipeline(runId: string): boolean {
  const controller = controllers.get(runId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function isPipelineActive(): boolean {
  return controllers.size > 0;
}

export function getActiveRunId(): string | null {
  if (controllers.size !== 1) return null;
  return controllers.keys().next().value ?? null;
}

// Register default phase handlers at module-load time so any caller of
// startPipeline gets a populated registry. Tests use __setPhaseRegistryForTest
// to swap in stubs.
import { resolveCandidate } from "./phases/resolveCandidate.js";
import { selectQuantPhase } from "./phases/selectQuantPhase.js";
import { downloadPhase } from "./phases/download.js";
import { benchPhase } from "./phases/bench.js";
import { autotunePhase } from "./phases/autotune.js";
import { activatePhase } from "./phases/activate.js";

registerPhase("resolving", resolveCandidate);
registerPhase("selecting", selectQuantPhase);
registerPhase("downloading", downloadPhase);
registerPhase("benching", benchPhase);
registerPhase("tuning", autotunePhase);
registerPhase("activating", activatePhase);

/** Re-drive any rows left in non-terminal status across a server restart.
 *  - downloading: real phase resumes from byte offset (HF Range support)
 *  - benching/tuning/activating: restart phase from scratch (cheap, idempotent)
 *  - pending/resolving/selecting: mark failed (interrupted before download) */
export async function resumeOrphans(): Promise<void> {
  const orphans = listActiveInstallRuns();
  if (orphans.length === 0) return;
  log.info(`resuming ${orphans.length} orphaned install run(s)`);
  for (const run of orphans) {
    if (
      run.status === "pending" ||
      run.status === "resolving" ||
      run.status === "selecting"
    ) {
      patchInstallRun(run.id, {
        status: "failed",
        failedPhase: run.status,
        errorMessage: "interrupted_before_download",
      });
      installPipelineEvents.emitEvent({ type: "phase", runId: run.id, phase: "failed" });
      continue;
    }
    void startPipeline(run.id).catch((err) =>
      log.error(`resume of ${run.id} failed: ${(err as Error).message}`),
    );
  }
}
