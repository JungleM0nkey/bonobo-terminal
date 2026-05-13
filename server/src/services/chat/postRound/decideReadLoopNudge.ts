/**
 * decideReadLoopNudge.ts (Phase D2, 2026-05-13)
 *
 * Threshold-based read-loop pressure detector. Catches the case where the
 * read cache + redundant-tool nudge both let a loop slip through — e.g.
 * separate-but-related reads that nonetheless suggest the model is stuck
 * re-investigating the same small set of files.
 *
 * Fires when, across the last 4 rounds:
 *   - 6+ successful reads were recorded by toolBatchExecutor AND
 *   - those reads cover at most 3 unique canonical paths.
 *
 * Single-shot per request (gated by `retryBudget.hasNudgeBudget()` shared
 * with the abandoned-intent and redundant-tool nudges) so the model never
 * gets a wall of these.
 */

import { createLogger } from "../../../utils/logger.js";
import {
  READ_LOOP_READ_COUNT_THRESHOLD,
  READ_LOOP_UNIQUE_PATHS_LIMIT,
  READ_LOOP_WINDOW_ROUNDS,
} from "../shared/orchestratorConstants.js";
import { READ_LOOP_NUDGE_PREFIX } from "../shared/orchestratorMessages.js";
import type { PostRoundContext, PostRoundDecision } from "./types.js";

const log = createLogger("orchestrator");

export function decideReadLoopNudge(ctx: PostRoundContext): PostRoundDecision | null {
  const { result, roundState, retryBudget, maxRoundsRemaining, currentMessages, conversationId, logTag, roundNumber } = ctx;

  if (!result.hasToolCalls) return null;
  if (maxRoundsRemaining <= 0) return null;
  if (roundState.isReadLoopNudgeFired()) return null;
  if (!retryBudget.hasNudgeBudget()) return null;

  const { totalReads, uniquePaths } = roundState.getReadLoopWindow(READ_LOOP_WINDOW_ROUNDS);
  if (totalReads < READ_LOOP_READ_COUNT_THRESHOLD) return null;
  if (uniquePaths > READ_LOOP_UNIQUE_PATHS_LIMIT) return null;

  retryBudget.tryNudge();
  roundState.markReadLoopNudgeFired();
  log.warn(
    `${logTag} Read-loop pressure: ${totalReads} reads across last ${READ_LOOP_WINDOW_ROUNDS} rounds touching ${uniquePaths} paths (round ${roundNumber})`,
    conversationId,
  );
  currentMessages.push({ role: "user" as const, content: READ_LOOP_NUDGE_PREFIX });
  return { kind: "continue", messages: currentMessages };
}
