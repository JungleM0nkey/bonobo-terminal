/**
 * ExternalDownloadAdapter — entries driven by an external process
 * (yt-dlp, gallery-dl, ikLlama updater) where progress is parsed from stdout
 * instead of being emitted by a managed transport.
 *
 * Persistence policy: durable state changes only on insert + terminal
 * transitions (markComplete / markError). Progress ticks mutate the
 * in-memory entry but skip the persistence write so a chatty progress stream
 * doesn't thrash the JSON file. The transient `downloaded` / `speed` /
 * `percent` fields are intentionally non-durable.
 *
 * Throttle behavior matches the managed runner: ProgressThrottler returns
 * true on its very first call, so the first progress event always lands at
 * subscribers; subsequent ticks respect the window.
 *
 * Terminal-status guard: external processes can emit a final stdout line
 * AFTER they've already been observed-as-complete by a higher-level handler
 * (yt-dlp's "[download] 100%" tick that arrives a beat after the process
 * exit, for example). reportProgress / markComplete / markError are all
 * no-ops on entries already in "complete" or "error" so a late tick can't
 * revive the entry to "downloading" or double-emit on a terminal one.
 */

import { createLogger } from "../../../utils/logger.js";
import type {
  DownloadEntry,
  DownloadGroup,
  DownloadSource,
  DownloadStatus,
} from "../types.js";
import type { DownloadStore } from "../downloadStore.js";
import type { GroupRegistry } from "../groupRegistry.js";
import type { GroupStateMachine } from "../groupStateMachine.js";

const log = createLogger("downloadCoordinator:external");

function isTerminal(status: DownloadStatus): boolean {
  return status === "complete" || status === "error";
}

export interface ExternalDownloadAdapterOptions {
  store: DownloadStore;
  groupRegistry: GroupRegistry;
  groupStateMachine: GroupStateMachine;
  /** Emit an "update" event with the inserted entry (first emit after insert). */
  emitUpdate: (id: string, entry: DownloadEntry) => void;
  /** Emit a "group:update" event when membership changes. */
  emitGroupUpdate: (groupId: string, group: DownloadGroup) => void;
}

export interface RegisterExternalOptions {
  url: string;
  filename: string;
  destPath: string;
  source?: DownloadSource;
  groupId?: string;
  meta?: Record<string, unknown>;
}

export interface ProgressTick {
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
}

export class ExternalDownloadAdapter {
  constructor(private readonly opts: ExternalDownloadAdapterOptions) {}

  /**
   * Track an externally-driven download. The returned entry starts in
   * "downloading" state — callers that have already finished the file should
   * use `coordinator.registerCompleted` instead.
   */
  register(opts: RegisterExternalOptions): DownloadEntry {
    const { store, groupRegistry, emitUpdate, emitGroupUpdate } = this.opts;

    // Validate group membership BEFORE we mutate any maps so a bad groupId
    // can't leave a half-attached entry behind.
    if (opts.groupId) {
      const group = groupRegistry.get(opts.groupId);
      if (!group) {
        throw new Error(`Unknown group: ${opts.groupId}`);
      }
      if (group.status !== "downloading") {
        throw new Error(
          `Group ${opts.groupId} is not accepting new members (status: ${group.status})`,
        );
      }
    }

    const id = crypto.randomUUID();
    const entry: DownloadEntry = {
      id,
      groupId: opts.groupId ?? null,
      source: opts.source ?? "yt-dlp",
      url: opts.url,
      filename: opts.filename,
      destPath: opts.destPath,
      status: "downloading",
      downloaded: 0,
      total: 0,
      speed: 0,
      percent: 0,
      startedAt: Date.now(),
      ...(opts.meta ? { meta: opts.meta } : {}),
    };

    store.insert(entry);

    if (opts.groupId) {
      groupRegistry.addMember(opts.groupId, id);
      const group = groupRegistry.get(opts.groupId)!;
      emitUpdate(id, entry);
      emitGroupUpdate(group.id, group);
    } else {
      emitUpdate(id, entry);
    }

    return entry;
  }

  /**
   * Update an external entry's progress fields. Silent no-op when `id` is
   * unknown — by the time a parser line lands, the entry may already have
   * been cancelled, and the caller has no easy way to know. Also no-ops on
   * entries already in terminal state to defend against late stdout ticks.
   *
   * Does NOT trigger group evaluation; only {@link markComplete} advances
   * the group state machine.
   */
  reportProgress(id: string, p: ProgressTick): void {
    const { store } = this.opts;
    const entry = store.get(id);
    if (!entry) {
      log.debug(`reportProgress for evicted id ${id}: percent=${p.percent}`);
      return;
    }
    if (isTerminal(entry.status)) {
      log.debug(`reportProgress ignored: ${id} is ${entry.status}`);
      return;
    }
    const throttler = store.getOrCreateThrottler(id);
    const shouldEmit = throttler.shouldReport();
    store.transition(
      id,
      {
        downloaded: p.downloaded,
        total: p.total,
        speed: p.speed,
        percent: p.percent,
        status: "downloading",
      },
      { persist: false, emit: shouldEmit },
    );
  }

  /**
   * Mark an external entry complete. If `opts.totalBytes` is supplied AND it
   * exceeds the entry's current total (which can happen when the parser only
   * ever saw 0% or the file size wasn't visible mid-stream), both `total`
   * and `downloaded` are reset to the authoritative byte count. Otherwise
   * `downloaded` snaps to `total` so the progress bar lands at 100%.
   *
   * No-ops on entries already in terminal state — a late completion signal
   * after an error (or a second completion signal) is silently ignored so we
   * don't double-emit or re-trigger group evaluation.
   *
   * Triggers group evaluation if this entry belongs to one.
   */
  markComplete(id: string, opts?: { totalBytes?: number }): void {
    const { store, groupStateMachine } = this.opts;
    const entry = store.get(id);
    if (!entry) {
      log.debug(`markComplete for evicted id ${id}`);
      return;
    }
    if (isTerminal(entry.status)) {
      log.debug(`markComplete ignored: ${id} is already ${entry.status}`);
      return;
    }

    const patch: Partial<DownloadEntry> = {
      status: "complete",
      percent: 100,
      speed: 0,
    };
    if (opts?.totalBytes !== undefined && opts.totalBytes > entry.total) {
      patch.total = opts.totalBytes;
      patch.downloaded = opts.totalBytes;
    } else {
      patch.downloaded = entry.total;
    }

    // External entries never attached a transport handle — detachHandle just
    // drops the per-id throttler so a late stdout progress line can't recreate
    // one on a terminal entry.
    store.detachHandle(id);
    store.transition(id, patch);

    if (entry.groupId) {
      void groupStateMachine.evaluate(entry.groupId);
    }
  }

  /**
   * Mark an external entry as errored. Cleans up the throttler bookkeeping
   * and (if the entry belongs to a group) fails the group through the state
   * machine. No-ops on entries already in terminal state.
   */
  markError(id: string, error: string): void {
    const { store, groupStateMachine } = this.opts;
    const entry = store.get(id);
    if (!entry) {
      log.debug(`markError for evicted id ${id}: ${error}`);
      return;
    }
    if (isTerminal(entry.status)) {
      log.debug(`markError ignored: ${id} is already ${entry.status}`);
      return;
    }

    store.detachHandle(id);
    store.transition(id, { status: "error", error, speed: 0 });

    if (entry.groupId) {
      groupStateMachine.fail(entry.groupId, `Member ${id} failed: ${error}`);
    }
  }
}
