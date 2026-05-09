/**
 * thinkingRescue.ts
 *
 * Rescue substantive thinking content when the model emitted reasoning
 * tokens but no visible answer. Extracted from chatOrchestrator.ts in
 * Phase 2 of the chat-refactoring roadmap.
 */

import { THINKING_RESCUE_MIN_CHARS } from "../shared/orchestratorConstants.js";

/**
 * Strips trailing DSML control tokens (e.g. `<｜END｜...`) from rescued
 * thinking content. Matches the first DSML token through end-of-string.
 */
export const THINKING_RESCUE_DSML_STRIP_REGEX = /<\uff5c[A-Z]+\uff5c[\s\S]*$/g;

/**
 * Returns the trimmed, DSML-stripped rescue string, or an empty string when
 * the input is missing or shorter-or-equal-to `THINKING_RESCUE_MIN_CHARS`
 * (strict `>` boundary preserves prior behavior).
 */
export function rescueThinking(thinking: string | undefined): string {
  const trimmed = thinking?.trim();
  if (!trimmed || trimmed.length <= THINKING_RESCUE_MIN_CHARS) return "";
  return trimmed.replace(THINKING_RESCUE_DSML_STRIP_REGEX, "").trim();
}
