/**
 * abandonedIntent.ts
 *
 * Heuristic detection for "abandoned tool intent" — model stated it would
 * perform an action ("let me scrape...", "I'll search...") but emitted EOS
 * before producing the tool call. Extracted from chatOrchestrator.ts in
 * Phase 2 of the chat-refactoring roadmap.
 *
 * The orchestrator gates the nudge on additional conditions
 * (`isLocalRequest`, `maxRoundsRemaining`, `nudgeRetried`, presence of
 * `assistantContent`/`roundUsage`); this module owns only the regex +
 * token-cap portion.
 */

import {
  INTENT_TOKEN_CAP,
  INTENT_TAIL_SCAN,
} from "../shared/orchestratorConstants.js";

/**
 * Regex detecting "abandoned tool intent" phrasing. The negative lookahead
 * excludes the common benign tail "let me know" / "I'll let you...".
 */
export const ABANDONED_INTENT_REGEX =
  /(?:let me|i'll|i will|i'm going to)\s+(?!know\b|let\b)\w/i;

/**
 * Returns true when `content` ends with abandoned-intent phrasing AND the
 * round produced fewer than `INTENT_TOKEN_CAP` completion tokens (a short
 * stop suggests the model bailed before emitting the tool call).
 */
export function detectAbandonedIntent(
  content: string,
  completionTokens: number,
): boolean {
  return (
    completionTokens < INTENT_TOKEN_CAP &&
    ABANDONED_INTENT_REGEX.test(content.slice(-INTENT_TAIL_SCAN))
  );
}
