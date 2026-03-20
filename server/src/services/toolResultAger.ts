/**
 * Tool Result Ager (Layer 1) -- compresses stale tool results after the model
 * has consumed them. Stale = before roundStartIndex + followed by assistant msg.
 *
 * Uses fast head/tail truncation instead of LLM summarization to avoid
 * blocking the orchestrator loop when summarizer services are slow/cold.
 * The model already consumed the full result in the previous round — the
 * compressed version only needs enough context for reference in follow-up rounds.
 */

import type { ChatMessage } from "../types/index.js";
import { truncateContent } from "./contextManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("tool-ager");

const STALE_THRESHOLD_CHARS = 1750;
const TRUNCATE_TARGET_CHARS = 1750;

/**
 * Compress stale tool results in-place.
 *
 * MUTATION: modifies elements of the input array via spread-reassignment.
 * Always returns the same array reference. The caller in chatOrchestrator
 * relies on this (compactIfNeeded uses reference identity to detect changes).
 */
export async function ageToolResults(
  messages: ChatMessage[],
  roundStartIndex: number,
): Promise<ChatMessage[]> {
  // Find the last assistant message before roundStartIndex
  let lastAssistantIdx = -1;
  for (let i = roundStartIndex - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      lastAssistantIdx = i;
      break;
    }
  }
  if (lastAssistantIdx < 0) return messages;

  let aged = 0;
  for (let i = 0; i < roundStartIndex; i++) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    if (typeof m.content !== "string") continue;
    if (m.content.startsWith("[Compressed]")) continue;
    if (m.content.length < STALE_THRESHOLD_CHARS) continue;
    if (i < lastAssistantIdx) {
      messages[i] = {
        ...messages[i],
        content: `[Compressed] ${truncateContent(m.content, TRUNCATE_TARGET_CHARS)}`,
      };
      aged++;
    }
  }

  if (aged > 0) log.info(`aging ${aged} stale tool result(s)`);
  return messages;
}
