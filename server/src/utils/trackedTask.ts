/**
 * Observable fire-and-forget — promotion of fireAndForget.ts.
 *
 * Wraps a Promise with a label. Logs failures at warn (not debug — failure of
 * a tracked task is genuine signal worth surfacing). Maintains a per-label
 * counter registry exposed via getTrackedTaskStats() — consumed by the
 * /system/tracked-tasks health endpoint (added in Phase I).
 *
 * The returned Promise<void> never rejects; await it only if you want to
 * sequence "task spawn complete" with subsequent work.
 */

import { createLogger } from "./logger.js";
import { getErrorMessage } from "./errorMessage.js";

const log = createLogger("trackedTask");

export interface TaskCounter {
  started: number;
  completed: number;
  failed: number;
  lastError: string | null;
  lastRunAt: number | null;
}

const counters: Record<string, TaskCounter> = {};

function ensureCounter(label: string): TaskCounter {
  if (!counters[label]) {
    counters[label] = {
      started: 0,
      completed: 0,
      failed: 0,
      lastError: null,
      lastRunAt: null,
    };
  }
  return counters[label];
}

/**
 * Track a fire-and-forget Promise. Always returns a Promise<void> that resolves
 * (never rejects) — caller may ignore it.
 */
export function trackedTask<T>(promise: Promise<T>, label: string): Promise<void> {
  const counter = ensureCounter(label);
  counter.started++;
  return promise.then(
    () => {
      counter.completed++;
      counter.lastRunAt = Date.now();
    },
    (err: unknown) => {
      counter.failed++;
      counter.lastError = getErrorMessage(err);
      counter.lastRunAt = Date.now();
      log.warn(`trackedTask "${label}" failed: ${counter.lastError}`);
    },
  );
}

/** Snapshot of the per-label counter registry (for the health endpoint). */
export function getTrackedTaskStats(): Record<string, TaskCounter> {
  // Return a deep-ish copy so callers can't mutate the registry.
  const snapshot: Record<string, TaskCounter> = {};
  for (const [label, c] of Object.entries(counters)) {
    snapshot[label] = { ...c };
  }
  return snapshot;
}

/** TEST-ONLY. Reset all counters. */
export function resetTrackedTaskStats(): void {
  for (const key of Object.keys(counters)) delete counters[key];
}
