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

/** User-role nudge appended before the forced finalization round when the round
 *  loop exhausts MAX_ROUNDS without the model emitting a final answer.
 *  2026-05-11 (Phase C1): tightened to ask for a done/pending/next-step
 *  manifest so the user always sees something actionable. */
export const MAX_ROUNDS_SYNTHESIS_NUDGE =
  "[System] You have reached the tool-call budget for this turn. Using the tool results already collected above, write the final answer. Include: (1) what's done, (2) what's still pending, (3) one concrete next step the user can take. Do not call any more tools. Be concise.";

/** SSE `content` banner emitted when the forced-finalization round produced
 *  zero content chars. Mirror of `EMPTY_RESPONSE_BANNER` for the max-rounds
 *  code path. Phase C2 of the multi-step finish-rate roadmap. */
export const EMPTY_SYNTHESIS_BANNER =
  "*The model exhausted its tool-call budget and was unable to write a closing summary. Tool calls above succeeded; click \"Continue this task\" or send a follow-up to keep going.*";

/** Plan-mode addendum to the synthesis nudge — fires only when planMode is on. */
export const MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM =
  " If you previously promised a plan but never wrote it, write it now.";

/** User-role nudge pushed when the same tool was just called with equivalent
 *  arguments in a recent round. Asks the model to use the existing result. */
export const REDUNDANT_TOOL_NUDGE_PREFIX =
  "[System] You already called this tool with equivalent arguments earlier in this turn. Use the existing result and answer the user — do not call this tool again.";

/** User-role nudge pushed when read-loop pressure crosses the D2 threshold
 *  (6+ successful reads across last 4 rounds touching ≤3 unique paths). */
export const READ_LOOP_NUDGE_PREFIX =
  "[System] You have read files repeatedly across the last 4 rounds. You have enough information. Make the requested change or stop.";
