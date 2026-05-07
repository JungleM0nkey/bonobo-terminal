/**
 * streamConfig.ts
 *
 * Timeout configuration and abort controller utilities for LLM streaming rounds.
 */

import { LIMITS } from "../../../config/limits.js";

const MAX_COMPLETION_TOKENS = LIMITS.maxCompletionTokens;
const LOCAL_STALL_TIMEOUT_MS = LIMITS.localStallTimeoutMs;
const REMOTE_STALL_TIMEOUT_MS = LIMITS.remoteStallTimeoutMs;
const LOCAL_ROUND_TIMEOUT_MS = LIMITS.localRoundTimeoutMs;
const REMOTE_ROUND_TIMEOUT_MS = LIMITS.remoteRoundTimeoutMs;

/** Configuration for a single streaming round. */
export interface StreamRoundConfig {
  /** Milliseconds before a stalled stream is aborted. */
  stallTimeoutMs: number;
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
  return {
    stallTimeoutMs: remoteConfig ? REMOTE_STALL_TIMEOUT_MS : LOCAL_STALL_TIMEOUT_MS,
    roundTimeoutMs: remoteConfig ? REMOTE_ROUND_TIMEOUT_MS : LOCAL_ROUND_TIMEOUT_MS,
    effectiveMaxTokens: isFollowUpRound ? 4096 : MAX_COMPLETION_TOKENS,
  };
}

/** Create an AbortController with an automatic round timeout.
 *  `resetTimer()` restarts the countdown — call it when a long-running tool
 *  sends a progress heartbeat to prove it's still alive. */
export function createRoundAbortController(
  roundTimeoutMs: number,
): { controller: AbortController; clearTimer: () => void; resetTimer: () => void } {
  const controller = new AbortController();
  let timer = setTimeout(
    () => controller.abort(new Error("Round timeout")),
    roundTimeoutMs,
  );
  controller.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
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
