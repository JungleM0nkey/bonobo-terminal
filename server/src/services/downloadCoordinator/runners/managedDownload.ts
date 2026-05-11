/**
 * ManagedDownloadRunner — spawns the EasyDL transport for a single managed
 * download and wires its five lifecycle callbacks back into the store + group
 * state machine.
 *
 * Per-id throttler ownership lives in the {@link DownloadStore}; the runner
 * just reads it. The 5 callbacks close over `id` + the throttler reference;
 * no extra `firstProgress` flag is needed (the throttler returns true on
 * its very first call).
 */

import { startEasyDL } from "../transport/easydl.js";
import type { EasyDLLike } from "../transport/easydl.js";
import type { TransportCallbacks, TransportHandle } from "../transport/types.js";
import type { DownloadEntry } from "../types.js";
import type { DownloadStore } from "../downloadStore.js";
import type { GroupStateMachine } from "../groupStateMachine.js";
import { cleanupChunks } from "../chunkCleanup.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("downloadCoordinator:managedRunner");

export type EasyDLFactory = (
  url: string,
  destPath: string,
  opts: unknown,
) => EasyDLLike;

export interface ManagedDownloadRunnerOptions {
  store: DownloadStore;
  groupStateMachine: GroupStateMachine;
  /** Test DI seam for easydl. Undefined in production (real EasyDl ctor). */
  easydlFactory?: EasyDLFactory;
}

export class ManagedDownloadRunner {
  constructor(private readonly opts: ManagedDownloadRunnerOptions) {}

  /**
   * Spawn the EasyDL transport for an entry and wire its callbacks. Returns
   * immediately; the lifecycle plays out asynchronously through the store's
   * notifier (which the coordinator wires to its EventEmitter).
   *
   * The entry is expected to already be in the store with its side tables
   * (extraHeaders, maxBytes) populated. The runner reads them from there.
   */
  start(id: string, entry: DownloadEntry): void {
    const { store, groupStateMachine, easydlFactory } = this.opts;

    const extraHeaders = store.getExtraHeaders(id);
    const maxBytes = store.getMaxBytes(id);
    const throttler = store.getOrCreateThrottler(id);

    const callbacks: TransportCallbacks = {
      onMetadata: ({ totalBytes, savedFilePath }) => {
        if (!store.has(id)) {
          log.debug(
            `callback onMetadata for evicted id ${id}: total=${totalBytes} savedFilePath=${savedFilePath}`,
          );
          return;
        }
        store.transition(id, {
          total: totalBytes,
          destPath: savedFilePath,
          status: "downloading",
        });
      },

      onProgress: ({ downloaded, speed, percent }) => {
        if (!store.has(id)) {
          log.debug(
            `callback onProgress for evicted id ${id}: downloaded=${downloaded} percent=${percent}`,
          );
          return;
        }
        // ProgressThrottler returns true on the very first call, so it
        // doubles as the "always emit the first event" flag the legacy code
        // tracked with a separate boolean.
        const shouldEmit = throttler.shouldReport();
        store.transition(
          id,
          { downloaded, speed, percent, status: "downloading" },
          { persist: false, emit: shouldEmit },
        );
      },

      onComplete: () => {
        const current = store.get(id);
        if (!current) {
          log.debug(`callback onComplete for evicted id ${id}`);
          return;
        }
        // Transport finished naturally — drop the handle without re-canceling.
        store.detachHandle(id);
        store.transition(id, {
          status: "complete",
          percent: 100,
          downloaded: current.total,
          speed: 0,
        });
        // Group state machine: now that this member is terminal, decide
        // whether the group as a whole can advance. Fire-and-forget — the
        // post-processor await is observed via group:complete / group:error.
        if (current.groupId) {
          void groupStateMachine.evaluate(current.groupId);
        }
      },

      onError: (err: Error) => {
        const current = store.get(id);
        if (!current) {
          log.debug(`callback onError for evicted id ${id}: ${err.message}`);
          return;
        }
        // Transport already errored — drop the handle without re-canceling.
        store.detachHandle(id);
        store.transition(id, {
          status: "error",
          error: err.message,
          speed: 0,
        });
        if (current.groupId) {
          groupStateMachine.fail(
            current.groupId,
            `Member ${id} failed: ${err.message}`,
          );
        }
      },

      onSizeLimitExceeded: (sizeBytes: number, limitBytes: number) => {
        const current = store.get(id);
        if (!current) {
          log.debug(
            `callback onSizeLimitExceeded for evicted id ${id}: size=${sizeBytes} limit=${limitBytes}`,
          );
          return;
        }
        // Handle already destroyed by the transport itself; just detach.
        store.detachHandle(id);
        cleanupChunks(current.destPath);

        const sizeGb = (sizeBytes / 1024 / 1024 / 1024).toFixed(1);
        const limitGb = (limitBytes / 1024 / 1024 / 1024).toFixed(1);
        const errorMsg = `File size ${sizeGb} GB exceeds ${limitGb} GB limit. Use exec_command with wget/curl for larger files.`;
        store.transition(id, { status: "error", error: errorMsg, speed: 0 });
        if (current.groupId) {
          groupStateMachine.fail(
            current.groupId,
            `Member ${id} failed: ${errorMsg}`,
          );
        }
      },
    };

    const transportOpts = {
      url: entry.url,
      destPath: entry.destPath,
      extraHeaders,
      ...(maxBytes !== undefined ? { maxBytes } : {}),
    };

    const handle: TransportHandle = startEasyDL(
      { ...transportOpts, factory: easydlFactory },
      callbacks,
    );

    store.attachHandle(id, handle);
  }
}
