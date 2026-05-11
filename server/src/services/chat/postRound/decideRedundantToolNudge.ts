/**
 * decideRedundantToolNudge.ts (Phase B1, 2026-05-11)
 *
 * Anti-thrash detector. When the model emits a tool call whose fingerprint
 * matches a successful tool call made in the prior `REDUNDANT_TOOL_LOOKBACK_ROUNDS`
 * rounds, push a single user-role nudge telling it to use the existing result
 * and answer the user.
 *
 * Gated by `retryBudget.hasNudgeBudget()` (single-shot per request, shared
 * with the abandoned-intent nudge) AND `roundState.isRedundantNudgeFired()`
 * so the nudge can never fire twice via two different fingerprints.
 *
 * Failed tool calls are NOT recorded in fingerprints (see toolBatchExecutor),
 * so a legitimate retry after `status: "error"` will not be considered
 * redundant — open-question #3 of the roadmap.
 */

import { createLogger } from "../../../utils/logger.js";
import { fingerprintToolCall } from "../utils/toolCallFingerprint.js";
import {
  REDUNDANT_TOOL_LOOKBACK_ROUNDS,
} from "../shared/orchestratorConstants.js";
import { REDUNDANT_TOOL_NUDGE_PREFIX } from "../shared/orchestratorMessages.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

/**
 * If the current round contains a tool call that matches a fingerprint from
 * one of the last `REDUNDANT_TOOL_LOOKBACK_ROUNDS` rounds, return a
 * "continue" decision that appends a user-role nudge.
 */
export function decideRedundantToolNudge(ctx: PostRoundContext): PostRoundDecision | null {
  const { result, roundState, roundNumber, retryBudget, maxRoundsRemaining, currentMessages, conversationId, logTag } = ctx;

  if (!result.hasToolCalls) return null;
  if (maxRoundsRemaining <= 0) return null;
  if (roundState.isRedundantNudgeFired()) return null;
  if (!retryBudget.hasNudgeBudget()) return null;

  // The current round's tool calls live on the LAST assistant message in
  // currentMessages (executeRound pushes one assistant message per tool batch).
  // Walk back from the end to find it; bail if the structure is unexpected.
  let assistantMsg: { tool_calls?: Array<{ function: { name: string; arguments: string } }> } | null = null;
  for (let i = currentMessages.length - 1; i >= 0; i--) {
    const m = currentMessages[i] as { role: string; tool_calls?: Array<{ function: { name: string; arguments: string } }> };
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      assistantMsg = m;
      break;
    }
    if (m.role === "user") break; // didn't find tool calls before the next user turn
  }
  if (!assistantMsg || !assistantMsg.tool_calls) return null;

  for (const tc of assistantMsg.tool_calls) {
    let args: Record<string, unknown> | null = null;
    try {
      args = tc.function.arguments ? JSON.parse(tc.function.arguments) as Record<string, unknown> : {};
    } catch {
      continue; // unparsable args can't be fingerprinted reliably
    }
    const fp = fingerprintToolCall(tc.function.name, args);
    const history = roundState.getFingerprintHistory(fp);
    // history was recorded by toolBatchExecutor for THIS round too — discard
    // any entries in the current round and look at earlier ones only.
    const priorRounds = history.filter((r) => r < roundNumber);
    if (priorRounds.length === 0) continue;
    const mostRecent = priorRounds[priorRounds.length - 1];
    if (roundNumber - mostRecent > REDUNDANT_TOOL_LOOKBACK_ROUNDS) continue;

    // Found a redundant call. Fire the nudge.
    retryBudget.tryNudge();
    roundState.markRedundantNudgeFired();
    const nudge = `${REDUNDANT_TOOL_NUDGE_PREFIX} (You called ${tc.function.name} in round ${mostRecent} with equivalent arguments; round ${roundNumber} is a duplicate.)`;
    log.warn(
      `${logTag} Redundant tool call detected: ${tc.function.name} (round ${roundNumber} repeats round ${mostRecent})`,
      conversationId,
    );
    currentMessages.push({ role: "user" as const, content: nudge });
    return { kind: "continue", messages: currentMessages };
  }

  return null;
}
