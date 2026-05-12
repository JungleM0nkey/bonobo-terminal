/**
 * LifecycleManager — boot, persist, and the orphan-file GC kick-off for the
 * DownloadCoordinator.
 *
 * Boot semantics:
 *   1. Read entries from the persistence adapter via {@link upgradeEntry}.
 *      Schema upgrades apply uniformly so tests injecting raw stubs hit the
 *      same code path as the file-backed adapter.
 *   2. Any record left mid-flight when the process previously died (status
 *      `downloading` / `queued` / `paused` / `verifying`) is rewritten to
 *      `status: "error"` with `"Server restarted"` so the UI never sees a
 *      zombie in-progress entry.
 *   3. The set of paths owned by entries that *would* have been in-flight
 *      seeds `runOrphanCleanup`'s knownPaths so in-flight chunk files aren't
 *      accidentally GC'd before their entry is observed.
 *
 * Persist semantics:
 *   - Adapter failures (disk full, permission denied) degrade to a single
 *     warn-log line; the store keeps mutating in memory. Matches the legacy
 *     coordinator policy — losing a progress tick on disk is better than
 *     crashing the store on a chatty stream.
 */

import { createLogger } from "../../utils/logger.js";
import { runOrphanCleanup } from "./orphanCleanup.js";
import { upgradeEntry } from "./persistence.js";
import type { DownloadEntry } from "./types.js";
import type { DownloadStore } from "./downloadStore.js";

const log = createLogger("downloadCoordinator:lifecycle");

export interface CoordinatorPersistence {
  load: () => Record<string, unknown>[];
  save: (entries: DownloadEntry[]) => void;
}

/**
 * Snapshot of the last persist-adapter failure. Sticky — does not clear on
 * subsequent successful persists; consumers compare `at` to `Date.now()` to
 * judge staleness. `count` accumulates across the process lifetime.
 */
export interface PersistErrorSnapshot {
  message: string;
  at: number;
  count: number;
}

export interface LifecycleManagerOptions {
  persistence: CoordinatorPersistence;
  /** Directory where managed downloads land — passed to orphan cleanup. */
  downloadDir: string;
  /** Skip the orphan-file GC pass at boot. Tests with hermetic tmp dirs use
   *  this so cleanup doesn't touch fixtures. Production paths leave unset. */
  skipOrphanCleanup?: boolean;
}

export class LifecycleManager {
  /**
   * Last persist failure observed, plus a cumulative count of failures since
   * process start. Null until the first failure. Sticky across subsequent
   * successful persists — staleness is the caller's job (compare `at` to
   * wall-clock time).
   */
  private lastPersistError: PersistErrorSnapshot | null = null;

  constructor(private readonly opts: LifecycleManagerOptions) {}

  /**
   * Restore persisted entries into the store and (unless suppressed) GC any
   * orphan .part / chunk files left over from a prior process. Idempotent —
   * meant to be called exactly once after the store is wired up.
   */
  boot(store: DownloadStore): void {
    this._loadFromDisk(store);
    // Phase C4: enforce the terminal-entry LRU cap after boot so a long-
    // running deployment that accumulated thousands of complete/error
    // entries before the cap was introduced still trims down on next start.
    const evicted = store.applyTerminalCapAfterBoot();
    if (evicted > 0) {
      log.info(`Trimmed ${evicted} terminal download entries to enforce cap`);
    }

    if (this.opts.skipOrphanCleanup) return;

    // Live entries (still queued / downloading / paused after the status
    // reset above) are protected so the GC pass can't race in-flight work.
    // After the reset, only entries already at terminal states survive with
    // their original status, but we collect the original-flight set for
    // defensive parity with the legacy code path.
    const knownPaths = new Set<string>();
    for (const entry of store.list()) {
      if (
        entry.status === "downloading" ||
        entry.status === "paused" ||
        entry.status === "queued"
      ) {
        knownPaths.add(entry.destPath);
      }
    }
    runOrphanCleanup({ root: this.opts.downloadDir, knownPaths });
  }

  /**
   * Crash-safe wrapper around the persistence adapter, wired into the store's
   * `persist` slot. Errors are logged, captured in {@link getLastPersistError},
   * and swallowed so a chatty progress stream that coincides with a disk-full
   * or permission error doesn't tear down the in-memory state.
   */
  persist(entries: DownloadEntry[]): void {
    try {
      this.opts.persistence.save(entries);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const prev = this.lastPersistError;
      this.lastPersistError = {
        message,
        at: Date.now(),
        count: (prev?.count ?? 0) + 1,
      };
      log.warn(`Failed to persist downloads: ${err}`);
    }
  }

  /**
   * Read the last persist failure observed since process start. Null if no
   * failure has ever happened. Snapshot-by-value — callers can't mutate the
   * internal state.
   */
  getLastPersistError(): PersistErrorSnapshot | null {
    return this.lastPersistError ? { ...this.lastPersistError } : null;
  }

  /**
   * Read persisted records, upgrade each through the schema migration, reset
   * any in-flight statuses to error, and insert them into the store without
   * emitting events (boot is not a state change subscribers should react to).
   */
  private _loadFromDisk(store: DownloadStore): void {
    const raw = this.opts.persistence.load();
    const entries = raw.map((r) => upgradeEntry(r));
    let resetCount = 0;
    for (const entry of entries) {
      if (
        entry.status === "downloading" ||
        entry.status === "queued" ||
        entry.status === "paused" ||
        entry.status === "verifying"
      ) {
        entry.status = "error";
        entry.error = "Server restarted";
        entry.speed = 0;
        resetCount++;
      }
      store.insertFromDisk(entry);
    }
    if (entries.length > 0) {
      log.info(
        `Loaded ${entries.length} download entries from disk${
          resetCount > 0 ? ` (${resetCount} interrupted → error)` : ""
        }`,
      );
    }
  }
}
