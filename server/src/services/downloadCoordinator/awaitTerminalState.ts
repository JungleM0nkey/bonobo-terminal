/**
 * awaitTerminalState — promise wrapper around the coordinator's `update` /
 * `removed` event stream.
 *
 * Returns a promise that resolves with the entry once it reaches
 * `status: "complete"`, rejects with a wrapped error on `status: "error"`,
 * rejects with a cancellation error when a `"removed"` event fires for `id`,
 * and rejects with an AbortError if the optional `signal` aborts.
 *
 * All event listeners are detached on every exit path — no leaks even when
 * the abort path runs concurrently with a terminal transition.
 *
 * Originally inlined in DownloadCoordinator.waitForCompletion; extracted so
 * future callers (e.g. group-level waits) can reuse the same race-safe
 * choreography without re-implementing the listener bookkeeping.
 */

import type { DownloadEntry } from "./types.js";
import {
  UnknownDownloadError,
  makeFailureError,
  makeAbortError,
} from "./errors.js";

/**
 * Minimal EventEmitter shape: only the `"update"` + `"removed"` slice of
 * `DownloadCoordinatorEvents` this module actually subscribes to. Typed
 * payloads land directly in the listener args — no `as` casts inside the
 * race-handling block below. The coordinator's typed-overload signatures
 * (see F6 in coordinator.ts) match this shape structurally, so callers pass
 * `this` directly.
 */
export interface TerminalStateEmitter {
  on(event: "update", listener: (id: string, entry: DownloadEntry) => void): this;
  on(event: "removed", listener: (id: string) => void): this;
  off(event: "update", listener: (id: string, entry: DownloadEntry) => void): this;
  off(event: "removed", listener: (id: string) => void): this;
}

export interface AwaitTerminalStateDeps {
  /** Look up the current entry. Returns null when the id is not tracked. */
  get: (id: string) => DownloadEntry | null;
  /** Cancel the underlying download — invoked on signal abort. */
  cancelDownload: (id: string) => boolean;
  /** Source of `"update"` and `"removed"` events. */
  emitter: TerminalStateEmitter;
}

/**
 * Resolve when `id`'s entry reaches a terminal state.
 *
 * - status === "complete"   → resolves with the entry
 * - status === "error"      → rejects with Error whose .cause carries the original message
 * - "removed" emit for `id` → rejects with cancellation Error
 * - signal aborts           → cancels the underlying download and rejects with AbortError
 * - id unknown at call time → rejects synchronously with UnknownDownloadError
 *
 * Listeners are removed on every exit path; no leaks.
 */
export function awaitTerminalState(
  deps: AwaitTerminalStateDeps,
  id: string,
  signal?: AbortSignal,
): Promise<DownloadEntry> {
  return new Promise<DownloadEntry>((resolve, reject) => {
    const existing = deps.get(id);
    if (!existing) {
      reject(new UnknownDownloadError(id));
      return;
    }

    // Synchronous short-circuit for already-terminal entries.
    if (existing.status === "complete") {
      resolve(existing);
      return;
    }
    if (existing.status === "error") {
      reject(makeFailureError(existing));
      return;
    }

    if (signal?.aborted) {
      // Best-effort cancel; entry may already be gone.
      deps.cancelDownload(id);
      reject(makeAbortError());
      return;
    }

    const onUpdate = (updatedId: string, entry: DownloadEntry): void => {
      if (updatedId !== id) return;
      if (entry.status === "complete") {
        cleanup();
        resolve(entry);
        return;
      }
      if (entry.status === "error") {
        cleanup();
        reject(makeFailureError(entry));
      }
    };

    const onRemoved = (removedId: string): void => {
      if (removedId !== id) return;
      cleanup();
      reject(new Error(`Download ${id} was cancelled`));
    };

    const onAbort = (): void => {
      cleanup();
      // Cancel under the listener-cleanup so we don't observe our own removed event.
      deps.cancelDownload(id);
      reject(makeAbortError());
    };

    const cleanup = (): void => {
      deps.emitter.off("update", onUpdate);
      deps.emitter.off("removed", onRemoved);
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    deps.emitter.on("update", onUpdate);
    deps.emitter.on("removed", onRemoved);
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}
