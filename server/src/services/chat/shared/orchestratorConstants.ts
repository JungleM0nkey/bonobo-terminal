/**
 * orchestratorConstants.ts
 *
 * Named constants extracted from chatOrchestrator.ts. No behavior change —
 * each value matches the inline literal it replaces.
 */

/** Maximum streaming rounds before forced finalization (was `let maxRounds = 10`). */
export const MAX_ROUNDS = 10;

/** Char threshold above which inline assistant content (no write_file) triggers a "model dumping code inline" warning. */
export const INLINE_DUMP_THRESHOLD = 5000;

/** Max completion tokens for a "short" response that may have abandoned a tool intent. */
export const INTENT_TOKEN_CAP = 150;

/** Fallback context window size when `preset?.contextSize` is unset. */
export const DEFAULT_CONTEXT_SIZE = 8192;

/** Minimum char length for thinking-rescue: only rescue substantive thinking content. */
export const THINKING_RESCUE_MIN_CHARS = 50;

/** Tail char count scanned by `isContentTruncated` for mid-tag HTML detection. */
export const TRUNCATION_TAIL_SCAN = 200;

/** Tail char count scanned for abandoned-intent regex match on assistant content. */
export const INTENT_TAIL_SCAN = 250;

/** Inner tail char count scanned by `isContentTruncated` for mid-string-literal detection. */
export const STRING_TAIL_SCAN = 60;

/** Max chars of system prompt captured into telemetry `systemPromptHead`. */
export const SYSTEM_PROMPT_HEAD_LIMIT = 2000;

/** Max completion tokens for the forced finalization synthesis round. */
export const SYNTHESIS_MAX_TOKENS = 4096;

/** How many prior rounds to scan for an identical tool-call fingerprint before
 *  considering it "redundant". A 3-round look-back matches the dump's pattern
 *  (rounds 8/9/10 all repeating the same read). */
export const REDUNDANT_TOOL_LOOKBACK_ROUNDS = 3;
