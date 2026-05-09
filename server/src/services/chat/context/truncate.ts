/**
 * Content truncation helpers — snap-to-line, head/tail preserving.
 * Pure / sync.
 */

import type { ChatMessage } from "../../../types/index.js";
import { estimateMessagesTokens } from "./tokenEstimator.js";

/**
 * Truncate text content preserving both head and tail (60/40 split by default).
 * Snaps to line boundaries so output is never mid-line.
 *
 * @param tailWeight — fraction of budget allocated to the tail (0-0.5, default 0.4)
 */
export function truncateContent(
  content: string,
  maxChars: number = 8000,
  tailWeight: number = 0.4,
): string {
  if (content.length <= maxChars) return content;

  const lines = content.split("\n");
  const headBudget = Math.floor(maxChars * (1 - tailWeight));
  const tailBudget = maxChars - headBudget;

  // Build head: first N lines that fit in headBudget
  const headLines: string[] = [];
  let headChars = 0;
  for (const line of lines) {
    const lineLen = line.length + 1; // +1 for newline
    if (headChars + lineLen > headBudget) break;
    headLines.push(line);
    headChars += lineLen;
  }

  // Build tail: last N lines that fit in tailBudget
  const tailLines: string[] = [];
  let tailChars = 0;
  for (let i = lines.length - 1; i >= headLines.length; i--) {
    const lineLen = lines[i].length + 1;
    if (tailChars + lineLen > tailBudget) break;
    tailLines.unshift(lines[i]);
    tailChars += lineLen;
  }

  const skippedLines = lines.length - headLines.length - tailLines.length;
  const skippedChars = content.length - headChars - tailChars;
  const skippedKB = (skippedChars / 1024).toFixed(1);

  const separator = `\n\n[... ${skippedLines} lines / ${skippedKB}KB omitted — showing first ${headLines.length} + last ${tailLines.length} lines ...]\n\n`;

  return headLines.join("\n") + separator + tailLines.join("\n");
}

/**
 * Truncate large tool result content within messages to fit token budget.
 * Used as a last-ditch fallback after group trimming has run its course.
 */
export function truncateToolResults(
  messages: ChatMessage[],
  maxTokens: number,
): ChatMessage[] {
  const result = messages.map((msg) => ({ ...msg }));
  let currentTokens = estimateMessagesTokens(result);

  if (currentTokens <= maxTokens) return result;

  // Find tool messages with large content, truncate from largest first
  const toolMsgs = result
    .map((msg, idx) => ({ msg, idx }))
    .filter(
      ({ msg }) =>
        msg.role === "tool" &&
        typeof msg.content === "string" &&
        msg.content.length > 1000,
    )
    .sort(
      (a, b) =>
        (b.msg.content as string).length - (a.msg.content as string).length,
    );

  for (const { idx } of toolMsgs) {
    if (currentTokens <= maxTokens) break;
    // Progressively shrink: try 4000, then 2000, then 1000 chars
    for (const limit of [4000, 2000, 1000]) {
      const current = result[idx].content as string;
      if (current.length > limit) {
        result[idx] = { ...result[idx], content: truncateContent(current, limit) };
        currentTokens = estimateMessagesTokens(result);
        if (currentTokens <= maxTokens) break;
      }
    }
  }

  return result;
}
