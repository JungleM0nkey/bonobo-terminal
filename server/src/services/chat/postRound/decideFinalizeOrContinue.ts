import type { PostRoundContext, PostRoundDecision } from "./types.js";

/**
 * Default fallthrough: no tool calls → finalize; tool calls present →
 * continue to next round.
 */
export function decideFinalizeOrContinue(ctx: PostRoundContext): PostRoundDecision {
  if (!ctx.result.hasToolCalls) return { kind: "finalize" };
  return { kind: "continue", messages: ctx.currentMessages };
}
