/**
 * Prompt token-budget computation.
 */

/**
 * Compute the prompt token budget: contextSize - maxCompletionTokens - overhead.
 */
export function computePromptBudget(
  contextSize: number,
  maxCompletionTokens: number,
): number {
  const overhead = 200; // chat template special tokens, role markers
  return Math.max(contextSize - maxCompletionTokens - overhead, 1024);
}
