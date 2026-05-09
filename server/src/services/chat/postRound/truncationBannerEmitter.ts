import { createLogger } from "../../../utils/logger.js";
import { TRUNCATION_BANNER } from "../shared/orchestratorMessages.js";
import { emitChatEvent } from "../sseEmitter.js";
import type { PostRoundContext } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Detect output truncation: model hit max_tokens ceiling but reported "stop"
 * instead of "length". Logs a warning and emits a TRUNCATION_BANNER SSE
 * content event when triggered. Pure side effect — does not affect the
 * dispatcher's decision flow.
 */
export async function emitTruncationBannerIfNeeded(ctx: PostRoundContext): Promise<void> {
  const { result, roundUsage, effectiveMaxTokens, conversationId, logTag, writeSSE } = ctx;
  if (
    roundUsage &&
    !result.hasToolCalls &&
    result.finishReason === "stop" &&
    roundUsage.completion_tokens >= effectiveMaxTokens
  ) {
    log.warn(
      `${logTag} Output truncated: completion_tokens (${roundUsage.completion_tokens}) reached max_tokens (${effectiveMaxTokens})`,
      conversationId,
    );
    await emitChatEvent(writeSSE, {
      type: "content",
      content: TRUNCATION_BANNER,
    });
  }
}
