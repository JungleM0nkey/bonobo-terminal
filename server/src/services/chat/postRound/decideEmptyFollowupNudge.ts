import { createLogger } from "../../../utils/logger.js";
import { FOLLOWUP_SYNTHESIS_NUDGE } from "../shared/orchestratorMessages.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Follow-up round produced no content — retry once. For remote models we
 * inject an explicit synthesis nudge; for local models we just rerun.
 */
export function decideEmptyFollowupNudge(ctx: PostRoundContext): PostRoundDecision | null {
  const { result, isFollowUpRound, maxRoundsRemaining, retryBudget, remoteConfig, currentMessages, conversationId, logTag } = ctx;
  if (
    !result.hasToolCalls &&
    isFollowUpRound &&
    !result.assistantContent &&
    maxRoundsRemaining > 0 &&
    retryBudget.hasNudgeBudget()
  ) {
    retryBudget.tryNudge();
    log.warn(
      `${logTag} Follow-up round produced no content, retrying once`,
      conversationId,
    );
    if (remoteConfig) {
      currentMessages.push({
        role: "user" as const,
        content: FOLLOWUP_SYNTHESIS_NUDGE,
      });
    }
    return { kind: "continue", messages: currentMessages };
  }
  return null;
}
