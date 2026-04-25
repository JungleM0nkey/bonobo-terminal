/**
 * Crash tracking for llama-server process lifecycle.
 *
 * Maintains a capped ring buffer of recent crash records for diagnostics.
 * Extracted from llamaManager.ts to separate crash bookkeeping from
 * process lifecycle management.
 */

/** Max number of crash records retained. */
const CRASH_HISTORY_MAX = 10;

export interface CrashRecord {
  timestamp: number;
  exitCode: number | null;
  signal: string;
  uptimeMs: number;
  autoRestarted: boolean;
  presetId: string | null;
}

export class CrashTracker {
  private _history: CrashRecord[] = [];

  /** Add a crash record to the ring buffer (max 10, oldest dropped first). */
  record(entry: CrashRecord): void {
    this._history.push(entry);
    if (this._history.length > CRASH_HISTORY_MAX) {
      this._history.shift();
    }
  }

  /** Recent crash history (newest last, defensive copy). */
  get history(): CrashRecord[] {
    return [...this._history];
  }

  /**
   * Count crashes recorded within the last `windowMs` milliseconds.
   * Used by crash-loop detection to refuse auto-restart after rapid successive failures.
   */
  recentCount(windowMs: number): number {
    const cutoff = Date.now() - windowMs;
    return this._history.filter((c) => c.timestamp >= cutoff).length;
  }

  /** Clear all crash records. */
  clear(): void {
    this._history = [];
  }
}
