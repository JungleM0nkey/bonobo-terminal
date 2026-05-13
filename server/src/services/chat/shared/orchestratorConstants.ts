/**
 * orchestratorConstants.ts
 *
 * Named constants extracted from chatOrchestrator.ts. No behavior change —
 * each value matches the inline literal it replaces.
 */

/**
 * Default maximum streaming rounds before forced finalization.
 *
 * 2026-05-11: bumped 10 → 16 per
 * docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md Phase A4.
 * Scaffold-style turns regularly need 12–15 rounds when the model uses
 * `exec_command cat > file` heredocs instead of batched writes. Per-request
 * override available via the `maxRounds` chat-request param (Phase B),
 * clamped by `BONOBO_MAX_ROUNDS_CEILING` (default 30).
 */
export const MAX_ROUNDS = 16;

/** Hard ceiling for the per-request `maxRounds` override.  Anything above
 *  this is clamped to this value (with a warn log) by `resolveMaxRounds`.
 *  Override with the `BONOBO_MAX_ROUNDS_CEILING` env var. */
export const MAX_ROUNDS_CEILING = (() => {
  const raw = process.env.BONOBO_MAX_ROUNDS_CEILING;
  if (!raw) return 30;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 30;
})();

/**
 * Resolve a per-request `maxRounds` value against the default + ceiling.
 * - missing / non-finite → `MAX_ROUNDS`
 * - below 1              → 1
 * - above ceiling        → clamped to `MAX_ROUNDS_CEILING` (caller may log)
 */
export function resolveMaxRounds(requested: number | undefined): {
  effective: number;
  clamped: boolean;
} {
  if (requested === undefined || !Number.isFinite(requested)) {
    return { effective: MAX_ROUNDS, clamped: false };
  }
  if (requested < 1) return { effective: 1, clamped: true };
  if (requested > MAX_ROUNDS_CEILING) {
    return { effective: MAX_ROUNDS_CEILING, clamped: true };
  }
  return { effective: Math.floor(requested), clamped: false };
}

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

/** Read-loop pressure detector (Phase D2, 2026-05-13). Fires the nudge when
 *  successful reads in the last N rounds is at least the count AND the
 *  unique paths touched is at most the limit. */
export const READ_LOOP_WINDOW_ROUNDS = 4;
export const READ_LOOP_READ_COUNT_THRESHOLD = 6;
export const READ_LOOP_UNIQUE_PATHS_LIMIT = 3;
