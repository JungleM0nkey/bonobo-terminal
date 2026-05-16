/**
 * Prompt token-budget computation.
 */

/** When a preset has no known context window (typical for remote models whose
 * provider's `/v1/models` doesn't expose `context_length`), assume a generous
 * 32k. Any modern remote model has at least this. The previous floor of 1024
 * caused aggressive trimming on remote conversations — the smart-trim layer
 * would drop the model's own previous assistant turn (e.g. a numbered menu)
 * by the time the user replied "1", making short follow-up turns unanswerable. */
const UNKNOWN_CONTEXT_FALLBACK = 32_768;

/** Floor budget when contextSize is known-small (rare; legacy local presets). */
const MIN_BUDGET = 1024;

/**
 * Compute the prompt token budget: contextSize - maxCompletionTokens - overhead.
 *
 * When `contextSize <= 0` the preset's context window is unknown — use a
 * generous fallback rather than collapsing to MIN_BUDGET.
 */
export function computePromptBudget(
  contextSize: number,
  maxCompletionTokens: number,
): number {
  const overhead = 200; // chat template special tokens, role markers
  const effectiveContext = contextSize > 0 ? contextSize : UNKNOWN_CONTEXT_FALLBACK;
  return Math.max(effectiveContext - maxCompletionTokens - overhead, MIN_BUDGET);
}
