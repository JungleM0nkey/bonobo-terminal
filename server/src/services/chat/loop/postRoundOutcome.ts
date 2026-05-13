/**
 * loop/postRoundOutcome.ts
 *
 * Analyses the result of a single streaming round and decides the next action:
 * return (error), continue (next round), or finalize.
 */

import type { ChatMessage } from "../../../types/index.js";
import type { executeRound } from "../round/executeRound.js";
import { RoundStateStore } from "../round/roundState.js";
import { RetryBudget } from "../shared/retryBudget.js";
import type { PostRoundContext, PostRoundDecision } from "../postRound/types.js";
import { emitTruncationBannerIfNeeded } from "../postRound/truncationBannerEmitter.js";
import { decideTruncationContinue } from "../postRound/decideTruncationContinue.js";
import { observeInlineDump } from "../postRound/inlineDumpObserver.js";
import { decideAbandonedIntentNudge } from "../postRound/decideAbandonedIntentNudge.js";
import { decideRedundantToolNudge } from "../postRound/decideRedundantToolNudge.js";
import { decideReadLoopNudge } from "../postRound/decideReadLoopNudge.js";
import { decideEmptyFollowupNudge } from "../postRound/decideEmptyFollowupNudge.js";
import { decideThinkingRescue } from "../postRound/decideThinkingRescue.js";
import { decideFinalizeOrContinue } from "../postRound/decideFinalizeOrContinue.js";

export type PostRoundAction =
  | { action: "return" }
  | { action: "continue"; messages: ChatMessage[] }
  | { action: "finalize" };

export interface PostRoundOutcomeParams {
  result: Awaited<ReturnType<typeof executeRound>>;
  roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  effectiveMaxTokens: number;
  currentMessages: ChatMessage[];
  roundState: RoundStateStore;
  isFollowUpRound: boolean;
  isLocalRequest: boolean;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  maxRoundsRemaining: number;
  retryBudget: RetryBudget;
  roundNumber: number;
  conversationId: string;
  logTag: string;
  writeSSE: (data: string) => Promise<void>;
}

function toAction(d: PostRoundDecision): PostRoundAction {
  if (d.kind === "return") return { action: "return" };
  if (d.kind === "finalize") return { action: "finalize" };
  return { action: "continue", messages: d.messages };
}

export async function handlePostRoundOutcome(params: PostRoundOutcomeParams): Promise<{ action: PostRoundAction }> {
  const ctx: PostRoundContext = {
    result: params.result,
    roundUsage: params.roundUsage,
    effectiveMaxTokens: params.effectiveMaxTokens,
    currentMessages: params.currentMessages,
    roundState: params.roundState,
    isFollowUpRound: params.isFollowUpRound,
    isLocalRequest: params.isLocalRequest,
    remoteConfig: params.remoteConfig,
    maxRoundsRemaining: params.maxRoundsRemaining,
    roundNumber: params.roundNumber,
    conversationId: params.conversationId,
    logTag: params.logTag,
    writeSSE: params.writeSSE,
    retryBudget: params.retryBudget,
  };

  await emitTruncationBannerIfNeeded(ctx);

  const truncation = decideTruncationContinue(ctx);
  if (truncation) return { action: toAction(truncation) };

  if (
    ctx.result.finishReason === "error" ||
    ctx.result.finishReason === "stalled" ||
    ctx.result.finishReason === "timeout"
  ) {
    return { action: { action: "return" } };
  }

  if (!ctx.result.hasToolCalls) {
    observeInlineDump(ctx);
  }

  // Anti-thrash (Phase B1): fire BEFORE abandoned-intent so a model that
  // re-runs the same tool inside an otherwise-coherent round still gets the
  // "use what you have" nudge. Both deciders share the single-shot nudge
  // budget so only one will ever land per request.
  const redundant = decideRedundantToolNudge(ctx);
  if (redundant) return { action: toAction(redundant) };

  // Phase D2: read-loop pressure (multiple paths, repeated). Runs after
  // redundant-tool because exact repetition is the cleaner signal.
  const readLoop = decideReadLoopNudge(ctx);
  if (readLoop) return { action: toAction(readLoop) };

  const abandoned = decideAbandonedIntentNudge(ctx);
  if (abandoned) return { action: toAction(abandoned) };

  const empty = decideEmptyFollowupNudge(ctx);
  if (empty) return { action: toAction(empty) };

  const rescue = await decideThinkingRescue(ctx);
  if (rescue) return { action: toAction(rescue) };

  return { action: toAction(decideFinalizeOrContinue(ctx)) };
}
