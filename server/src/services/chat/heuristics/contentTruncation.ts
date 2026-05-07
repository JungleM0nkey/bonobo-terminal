/**
 * contentTruncation.ts
 *
 * Heuristic detection for assistant content that was cut off mid-stream
 * (unterminated code fence, mid-HTML tag, or mid-string literal). Extracted
 * from chatOrchestrator.ts in Phase 2 of the chat-refactoring roadmap.
 *
 * Behavior must remain identical to the previous inline implementation —
 * see contentTruncation.test.ts for characterization tests.
 */

import {
  TRUNCATION_TAIL_SCAN,
  STRING_TAIL_SCAN,
} from "../shared/orchestratorConstants.js";

/**
 * Heuristic: detect if `content` was cut off mid-code-block, mid-HTML tag, or
 * mid-string literal.
 *
 * Checks (in order):
 *   1. Unterminated CommonMark code fence (odd count of leading-space ``` lines;
 *      tab-prefixed lines are ignored per CommonMark §4.5).
 *   2. Mid-HTML tag in the last `TRUNCATION_TAIL_SCAN` chars.
 *   3. Mid-string literal (opening quote without close) in the last
 *      `STRING_TAIL_SCAN` chars of that tail window.
 */
export function isContentTruncated(content: string): boolean {
  // Unterminated code fence (odd number of ```).
  // Allow up to 3 leading spaces per CommonMark (indented inside list items etc.).
  // Only literal spaces — tabs disqualify a line from being a fence under CommonMark §4.5.
  const fenceCount = (content.match(/^ {0,3}```/gm) || []).length;
  if (fenceCount % 2 !== 0) return true;
  // Cut off mid-HTML tag (scan last 200 chars)
  const tail = content.slice(-TRUNCATION_TAIL_SCAN);
  if (/<[a-zA-Z][^>]*$/.test(tail)) return true;
  // Cut off mid-string literal: opening quote (preceded by whitespace/=/[/(/:)
  // with no matching close before end-of-string
  if (/(?:^|[\s=(\[,:])["'][^"']*$/.test(tail.slice(-STRING_TAIL_SCAN))) return true;
  return false;
}
