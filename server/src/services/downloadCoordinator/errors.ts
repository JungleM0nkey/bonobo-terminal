/**
 * Error types and constructors used by DownloadCoordinator.
 *
 * Kept separate from the coordinator so test code (and the public index
 * barrel) can import them without pulling the whole coordinator graph.
 */

import type { DownloadEntry } from "./types.js";

/** Thrown by waitForCompletion when the requested id is not tracked. */
export class UnknownDownloadError extends Error {
  constructor(public readonly id: string) {
    super(`Unknown download id: ${id}`);
    this.name = "UnknownDownloadError";
  }
}

/**
 * Build the rejection error for waitForCompletion when an entry has reached
 * status === "error". The original message is preserved in `.cause` so callers
 * can branch on it without parsing the wrapping string.
 */
export function makeFailureError(entry: DownloadEntry): Error {
  const msg = entry.error ?? "Download failed";
  return new Error(`Download ${entry.id} failed: ${msg}`, { cause: new Error(msg) });
}

/** DOMException AbortError — matches what fetch/AbortSignal idiomatically throw. */
export function makeAbortError(): Error {
  return new DOMException("The operation was aborted", "AbortError");
}
