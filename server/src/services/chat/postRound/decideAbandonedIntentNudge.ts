import { createLogger } from "../../../utils/logger.js";
import { detectAbandonedIntent } from "../heuristics/abandonedIntent.js";
import { ABANDONED_INTENT_NUDGE } from "../shared/orchestratorMessages.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Abandoned tool intent: model said "let me scrape...", "I'll search..." etc.
 * but emitted EOS without generating the tool call XML. Common with smaller
 * local models on XML tool calling. Nudge once to continue.
 */
export function decideAbandonedIntentNudge(ctx: PostRoundContext): PostRoundDecision | null {
  const { result, isLocalRequest, roundUsage, maxRoundsRemaining, retryBudget, currentMessages, conversationId, logTag } = ctx;
  if (
    !result.hasToolCalls &&
    result.assistantContent &&
    isLocalRequest &&
    roundUsage &&
    maxRoundsRemaining > 0 &&
    retryBudget.hasNudgeBudget() &&
    detectAbandonedIntent(result.assistantContent, roundUsage.completion_tokens)
  ) {
    retryBudget.tryNudge();
    log.warn(
      `${logTag} Abandoned tool intent detected (${roundUsage.completion_tokens} tokens), nudging continuation`,
      conversationId,
    );
    currentMessages.push(
      { role: "assistant" as const, content: result.assistantContent },
      { role: "user" as const, content: ABANDONED_INTENT_NUDGE },
    );
    return { kind: "continue", messages: currentMessages };
  }
  return null;
}
