/**
 * round/stuckDetection.ts
 *
 * Analyzes tool calls and updates stuck detection state to break infinite loops.
 */

import { createLogger } from "../../../utils/logger.js";
import type { RoundStateStore } from "./roundState.js";

const log = createLogger("round-executor");

/** Analyze tool calls and update stuck detection state. */
export function processStuckDetection(
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
  state: RoundStateStore,
  logTag: string,
  conversationId: string,
): void {
  // Detect when the model loops on read_terminal or repeatedly fails
  const allReadTerminal = toolCalls.every((tc) => tc.name === "read_terminal");
  const allErrors = toolCalls.every((tc) => {
    const result = state.getMessages().findLast(
      (m: { tool_call_id?: string }) => m.tool_call_id === tc.id,
    );
    const content = typeof result?.content === "string" ? result.content : "";
    return (
      content.startsWith("[stderr]") ||
      (content.startsWith("[exit code:") && content.length < 25)
    );
  });

  const stuckDetector = state.getStuckDetector();
  // Record tool calls and errors into the StuckDetector
  if (allReadTerminal) {
    stuckDetector.recordToolCall({ name: "read_terminal" });
  } else {
    const firstNonRT = toolCalls.find((tc) => tc.name !== "read_terminal");
    if (firstNonRT) stuckDetector.recordToolCall({ name: firstNonRT.name });
  }
  if (allErrors) {
    stuckDetector.recordError();
  } else {
    stuckDetector.clearErrors();
  }

  // Break out if stuck
  const stuckCheck = stuckDetector.isStuck();
  if (stuckCheck.stuck) {
    log.warn(
      `${logTag} Stuck detection: ${stuckCheck.reason} -- injecting hint (round ${state.getRoundNumber()})`,
      conversationId,
    );
    state.appendMessage({
      role: "user",
      content:
        "[System] You appear to be stuck in a loop. Stop retrying and present what you have. " +
        "If a command keeps failing, explain the issue to the user instead of retrying.",
    });
  }
}
