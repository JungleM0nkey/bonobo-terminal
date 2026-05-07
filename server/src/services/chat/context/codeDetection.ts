/**
 * Heuristic: does a user message look code-related?
 * Used for conditional repomap inclusion in `prepareOrchestration`.
 */

/** Keywords suggesting the user is asking about code/files (word-boundary matching). */
export const CODE_RELATED_PATTERN =
  /\b(code|file|function|class|import|error|bug|fix|refactor|implement|compile|debug|module|component|package|library|framework|endpoint|schema|database|migration|deploy|config|interface|struct)\b/i;

/**
 * Check if a user message is code-related (for conditional repomap inclusion).
 */
export function isCodeRelated(message: string): boolean {
  return CODE_RELATED_PATTERN.test(message);
}
