/**
 * round/streamErrorClassifier.ts
 *
 * Classifies stream read errors and emits SSE error events for known recoverable categories.
 */

import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { emitChatEvent } from "../sseEmitter.js";
import type { RoundResult } from "./types.js";
import type { RoundStateStore } from "./roundState.js";

const log = createLogger("round-executor");

/**
 * Classify a stream read error and report it via SSE if it is a known
 * recoverable category (stall, timeout, or stream abort).
 *
 * Returns a finish reason string if the error was fully handled (SSE
 * messages sent, caller should treat the round as done). Returns `null`
 * for unknown errors that should be re-thrown to the outer catch.
 */
export async function classifyAndReportStreamError(
  readErr: unknown,
  state: RoundStateStore,
  roundUsage: RoundResult["roundUsage"],
  assistantContent: string,
  isRemote: boolean,
  logTag: string,
  conversationId: string,
  writeSSE: (data: string) => Promise<void>,
): Promise<RoundResult["finishReason"] | null> {
  const msg = getErrorMessage(readErr);
  const isStall = msg.includes("stalled");
  const isTimeout =
    readErr instanceof DOMException && readErr.name === "TimeoutError";
  const isStreamAbort =
    msg.includes("aborted") ||
    msg.includes("terminated") ||
    msg.includes("network error") ||
    msg.includes("connection closed") ||
    (readErr instanceof DOMException && readErr.name === "AbortError");

  if (isStall || isTimeout) {
    const reason = isTimeout ? "Round exceeded 120s time limit" : msg;
    log.error(`${logTag} ${reason}`, conversationId);
    await emitChatEvent(writeSSE, {
      type: "error",
      error:
        "The model stopped responding. Try again or restart the model from Settings.",
    });
    await writeSSE("[DONE]");
    return isTimeout ? "timeout" : "stalled";
  }

  if (isStreamAbort) {
    const source = isRemote ? "Remote API" : "Local model";
    const hint = isRemote
      ? "The provider may be overloaded -- try again or switch to a local model."
      : "The model server connection was interrupted -- try sending your message again.";
    log.error(
      `${logTag} ${source} stream aborted in round ${state.getRoundNumber()}: ${msg}`,
      conversationId,
    );
    await emitChatEvent(writeSSE, {
      type: "error",
      error: `${source} connection dropped. ${hint}`,
    });
    await writeSSE("[DONE]");
    return "error";
  }

  // Unknown error -- log diagnostic info but let the caller re-throw
  log.error(
    `${logTag} Stream read error in round ${state.getRoundNumber()}: ${msg} | contentChars=${assistantContent.length} | roundUsage=${roundUsage ? `${roundUsage.prompt_tokens}p/${roundUsage.completion_tokens}c` : "none"}`,
    conversationId,
  );
  return null;
}
