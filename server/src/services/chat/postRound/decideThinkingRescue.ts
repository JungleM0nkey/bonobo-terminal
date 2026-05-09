import { createLogger } from "../../../utils/logger.js";
import { rescueThinking } from "../heuristics/thinkingRescue.js";
import { EMPTY_RESPONSE_BANNER } from "../shared/orchestratorMessages.js";
import { emitChatEvent } from "../sseEmitter.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Stream ended with zero content chars — try to rescue substantive thinking
 * text as content. If nothing usable, emit the EMPTY_RESPONSE_BANNER. Either
 * way the round finalizes.
 */
export async function decideThinkingRescue(ctx: PostRoundContext): Promise<PostRoundDecision | null> {
  const { result, roundState, conversationId, logTag, writeSSE } = ctx;
  if (result.hasToolCalls || roundState.getTotalContentChars() !== 0) return null;

  const rescued = rescueThinking(roundState.getAccumulatedThinking());
  if (rescued) {
    log.warn(
      `${logTag} Rescuing ${rescued.length} chars from thinking as content (model misrouted output)`,
      conversationId,
    );
    await emitChatEvent(writeSSE, { type: "content", content: rescued });
    roundState.replaceContent(rescued);
  } else {
    log.warn(
      `${logTag} Stream ended with zero content chars (model may have only emitted thinking tokens or returned empty)`,
      conversationId,
    );
    await emitChatEvent(writeSSE, {
      type: "content",
      content: EMPTY_RESPONSE_BANNER,
    });
  }
  return { kind: "finalize" };
}
