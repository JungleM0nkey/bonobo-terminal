/**
 * Concurrency guard for singleton tasks.
 *
 * Replaces the duplicated module-level `let isRunning = false` pattern
 * found in llama.ts (speedTestRunning, autoTuneRunning) and benchmarks.ts.
 */

export interface TaskGuard {
  /** Try to acquire the guard. Returns true if acquired, false if already running. */
  acquire(): boolean;
  /** Release the guard, allowing the task to run again. */
  release(): void;
  /** Check whether the task is currently running. */
  isRunning(): boolean;
}

/** Creates a guard that ensures only one instance of a task runs at a time. */
export function createTaskGuard(): TaskGuard {
  let running = false;

  return {
    acquire(): boolean {
      if (running) return false;
      running = true;
      return true;
    },
    release(): void {
      running = false;
    },
    isRunning(): boolean {
      return running;
    },
  };
}
