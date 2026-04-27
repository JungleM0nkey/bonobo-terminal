/**
 * orchestratorMessages.ts
 *
 * User-facing strings emitted by the chat orchestrator. Extracted verbatim
 * from chatOrchestrator.ts — values match the original inline literals.
 */

/** SSE `content` payload appended when the model hits the token ceiling but reports "stop". */
export const TRUNCATION_BANNER =
  "\n\n---\n*[Output truncated — reached token limit. Send a follow-up message to continue.]*\n";

/** User-role nudge pushed after detecting mid-code truncation, asking the model to continue. */
export const MID_CODE_NUDGE =
  "[System] Your output was cut off mid-code. Continue exactly where you left off — do not repeat what you already wrote.";

/** User-role nudge pushed after detecting an abandoned tool intent. */
export const ABANDONED_INTENT_NUDGE =
  "[System] You stopped mid-task. Continue — execute the tool call you described.";

/** User-role nudge pushed when a follow-up round produced no synthesized content. */
export const FOLLOWUP_SYNTHESIS_NUDGE =
  "[System] You have tool results available above. Synthesize them into a clear, helpful response for the user. Do not call any more tools.";

/** SSE `content` banner emitted when stream ends with zero content chars and no rescuable thinking. */
export const EMPTY_RESPONSE_BANNER =
  "*The model returned an empty response. This can happen when the model spends its entire token budget on reasoning without producing a final answer. Try rephrasing your question or switching to a different model.*";
