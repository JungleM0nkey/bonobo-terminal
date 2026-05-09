import { createLogger } from "../../../utils/logger.js";
import { isContentTruncated } from "../heuristics/contentTruncation.js";
import { MID_CODE_NUDGE } from "../shared/orchestratorMessages.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Auto-continue when content appears truncated mid-code-block (unterminated
 * fences, cut-off HTML tags, etc.) and we have rounds + budget left.
 */
export function decideTruncationContinue(ctx: PostRoundContext): PostRoundDecision | null {
  const { result, maxRoundsRemaining, retryBudget, currentMessages, roundNumber, conversationId, logTag } = ctx;
  if (
    !result.hasToolCalls &&
    result.assistantContent &&
    maxRoundsRemaining > 0 &&
    retryBudget.hasTruncationBudget() &&
    result.finishReason === "stop" &&
    isContentTruncated(result.assistantContent)
  ) {
    retryBudget.tryTruncation();
    log.warn(
      `${logTag} Content appears truncated mid-code, nudging continuation (round ${roundNumber})`,
      conversationId,
    );
    currentMessages.push(
      { role: "assistant" as const, content: result.assistantContent },
      { role: "user" as const, content: MID_CODE_NUDGE },
    );
    return { kind: "continue", messages: currentMessages };
  }
  return null;
}
