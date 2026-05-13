/**
 * streamConfig.ts
 *
 * Timeout configuration and abort controller utilities for LLM streaming rounds.
 */

import { LIMITS } from "../../../config/limits.js";

const MAX_COMPLETION_TOKENS = LIMITS.maxCompletionTokens;
const LOCAL_STALL_TIMEOUT_MS = LIMITS.localStallTimeoutMs;
const REMOTE_STALL_TIMEOUT_MS = LIMITS.remoteStallTimeoutMs;
const REMOTE_STALL_WARN_SOFT_MS = LIMITS.remoteStallWarnSoftMs;
const REMOTE_STALL_WARN_HARD_MS = LIMITS.remoteStallWarnHardMs;
const LOCAL_ROUND_TIMEOUT_MS = LIMITS.localRoundTimeoutMs;
const REMOTE_ROUND_TIMEOUT_MS = LIMITS.remoteRoundTimeoutMs;

/** Configuration for a single streaming round. */
export interface StreamRoundConfig {
  /** Milliseconds before a stalled stream is aborted. */
  stallTimeoutMs: number;
  /** Soft idle tier — emits `stream_warning` tier=soft. 0 = disabled. */
  stallWarnSoftMs: number;
  /** Hard idle tier — emits `stream_warning` tier=hard. 0 = disabled. */
  stallWarnHardMs: number;
  /** Milliseconds before the entire round is aborted. */
  roundTimeoutMs: number;
  /** Max tokens to request from the LLM. */
  effectiveMaxTokens: number;
}

/** Get timeout configuration for a streaming round. */
export function getStreamConfig(
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined,
  isFollowUpRound: boolean,
): StreamRoundConfig {
  // Warn tiers are tuned for remote providers where the 180s hard cap
  // applies. Local llama-server stalls at 60s, which is at or below the
  // hard-tier threshold — emitting both warns there would be noisy, so
  // leave them disabled in the local case.
  return {
    stallTimeoutMs: remoteConfig ? REMOTE_STALL_TIMEOUT_MS : LOCAL_STALL_TIMEOUT_MS,
    stallWarnSoftMs: remoteConfig ? REMOTE_STALL_WARN_SOFT_MS : 0,
    stallWarnHardMs: remoteConfig ? REMOTE_STALL_WARN_HARD_MS : 0,
    roundTimeoutMs: remoteConfig ? REMOTE_ROUND_TIMEOUT_MS : LOCAL_ROUND_TIMEOUT_MS,
    effectiveMaxTokens: isFollowUpRound ? 4096 : MAX_COMPLETION_TOKENS,
  };
}

/** Create an AbortController with an automatic round timeout.
 *  `resetTimer()` restarts the countdown — call it when a long-running tool
 *  sends a progress heartbeat to prove it's still alive.
 *  When an `externalSignal` is provided, its abort event also aborts the
 *  round (used by the SSE `onAbort` hook to cancel in-flight LLM fetches
 *  when the client disconnects mid-tool-execution). */
export function createRoundAbortController(
  roundTimeoutMs: number,
  externalSignal?: AbortSignal,
): { controller: AbortController; clearTimer: () => void; resetTimer: () => void } {
  const controller = new AbortController();
  let timer = setTimeout(
    () => controller.abort(new Error("Round timeout")),
    roundTimeoutMs,
  );
  controller.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });

  // Wire the external (client-disconnect) signal to abort this round. If
  // the external signal has already aborted by the time we attach, mirror
  // it immediately. The listener is one-shot — once the round controller
  // aborts, the timer clear listener above tears itself down.
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason ?? new Error("Client disconnected"));
    } else {
      const onExternalAbort = () => {
        if (!controller.signal.aborted) {
          controller.abort(externalSignal.reason ?? new Error("Client disconnected"));
        }
      };
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      // Detach the external listener once this round ends naturally so we
      // don't leak listeners on the request-scoped signal across rounds.
      controller.signal.addEventListener(
        "abort",
        () => externalSignal.removeEventListener("abort", onExternalAbort),
        { once: true },
      );
    }
  }

  return {
    controller,
    clearTimer: () => clearTimeout(timer),
    resetTimer: () => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        timer = setTimeout(
          () => controller.abort(new Error("Round timeout")),
          roundTimeoutMs,
        );
      }
    },
  };
}
