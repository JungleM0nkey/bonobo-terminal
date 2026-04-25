/**
 * Sandbox PID tracker — kills any in-flight sandbox processes when the
 * bonobo-terminal server itself exits.
 *
 * Both bwrapBackend and smolvmBackend call `trackPid(pid)` right after they
 * spawn the sandbox process, and `untrackPid(pid)` in their finally block.
 * The `process.on("exit")` handler is registered lazily on first use so the
 * module stays side-effect-free on import.
 */

const activePids = new Set<number>();
let exitHandlerRegistered = false;

function ensureExitHandler(): void {
  if (exitHandlerRegistered) return;
  process.on("exit", () => {
    for (const pid of activePids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch { /* expected: process already dead */ }
    }
  });
  exitHandlerRegistered = true;
}

export function trackPid(pid: number): void {
  ensureExitHandler();
  activePids.add(pid);
}

export function untrackPid(pid: number): void {
  activePids.delete(pid);
}

/** For tests only. */
export function __getTrackedPidsForTesting(): ReadonlySet<number> {
  return activePids;
}
