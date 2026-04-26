/**
 * Per-repo consecutive-failure counter for HF Hub calls. Used to demote
 * noisy transient errors to .debug while still promoting persistent failure
 * (3 in a row) to .warn for ops visibility. Auth-class errors always warn —
 * they need user action regardless.
 *
 * Owns its own private `hfFailureCounter` Map; reset helper exposed for tests.
 */

import { HFAuthError } from "./client.js";

/** Classification used to decide log severity for HF-side errors.
 *  - "transient" → network timeout / 5xx / 429 (retry-safe, demote to debug
 *    unless repeating). Promoted to warn after 3 consecutive failures for
 *    the same repoId.
 *  - "auth" → 401 needs-token / 403 gated. Always warn — requires user action.
 *  - "other" → unknown / non-retry errors. Treated like "transient" for
 *    throttling (still promote after 3) so UI never goes quiet forever. */
export type HFErrorClass = "transient" | "auth" | "other";

const HF_WARN_PROMOTE_AFTER = 3;
const hfFailureCounter = new Map<string, number>();

/** Inspect an unknown error and classify it for log-severity routing. */
export function classifyHFError(err: unknown): HFErrorClass {
  if (err instanceof HFAuthError) {
    if (err.status === 401 || err.status === 403) return "auth";
    return "transient"; // 429 → retry-safe
  }
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string } | null)?.code;
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "EAI_AGAIN" ||
    code === "ENETUNREACH" ||
    code === "UND_ERR_SOCKET"
  ) {
    return "transient";
  }
  // "HF … failed: 5xx" / "HF … failed: 429"
  const statusMatch = msg.match(/failed:\s*(\d{3})/);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    if (status === 429 || status >= 500) return "transient";
  }
  return "other";
}

/** Record a failure for `repoId`. Returns true if the failure should be
 *  logged at .warn (auth errors always, transient after 3 in a row), or
 *  false if it should stay at .debug. */
export function noteHFFailure(repoId: string, kind: HFErrorClass): boolean {
  if (kind === "auth") return true;
  const next = (hfFailureCounter.get(repoId) ?? 0) + 1;
  hfFailureCounter.set(repoId, next);
  return next >= HF_WARN_PROMOTE_AFTER;
}

/** Reset a repo's consecutive-failure counter on a successful call. */
export function noteHFSuccess(repoId: string): void {
  hfFailureCounter.delete(repoId);
}

/** Test-only reset. Not part of the public API. */
export function _resetHFFailureCounterForTests(): void {
  hfFailureCounter.clear();
}
