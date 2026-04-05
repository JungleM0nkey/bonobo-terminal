/**
 * Tool Result Ager (Layer 1) -- compresses stale tool results after the model
 * has consumed them. Stale = before roundStartIndex + followed by assistant msg.
 *
 * Uses local Granite 4.0 350M for semantic compression (~100ms) when available,
 * falling back to head/tail truncation when the local summarizer is unavailable.
 *
 * The model already consumed the full result in the previous round — the
 * compressed version only needs enough context for reference in follow-up rounds.
 */

import type { ChatMessage } from "../types/index.js";
import { truncateContent } from "./contextManager.js";
import {
  summarizeLocal350M,
  isLocalSummarizerReady,
} from "./localSummarizerService.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("tool-ager");

const STALE_THRESHOLD_CHARS = 1750;
const TRUNCATE_TARGET_CHARS = 1750;

const TOOL_COMPRESS_PROMPT =
  "Compress this tool output into a brief summary. " +
  "Keep: file paths, key values, error messages, command outputs, numbers, IPs/ports. " +
  "Remove: verbose raw data, whitespace, redundant lines, boilerplate. " +
  "Output only the compressed result, no preamble.";

/** Timeout for LLM-based compression. Must be fast to avoid blocking orchestrator. */
const LLM_COMPRESS_TIMEOUT_MS = 300;

/**
 * Compress a single tool result: try LLM first, fall back to truncation.
 */
async function compressToolResult(content: string): Promise<string> {
  // Try local Granite 350M for semantic compression
  if (isLocalSummarizerReady()) {
    try {
      const summary = await Promise.race([
        summarizeLocal350M(content, TOOL_COMPRESS_PROMPT, 256),
        new Promise<null>((r) => setTimeout(() => r(null), LLM_COMPRESS_TIMEOUT_MS)),
      ]);
      if (summary) return summary;
    } catch {
      // LLM failed — fall through to truncation
    }
  }

  // Fallback: head/tail truncation
  return truncateContent(content, TRUNCATE_TARGET_CHARS);
}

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

  // Collect stale tool results
  const staleIndices: number[] = [];
  for (let i = 0; i < roundStartIndex; i++) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    if (typeof m.content !== "string") continue;
    if (m.content.startsWith("[Compressed]")) continue;
    if (m.content.length < STALE_THRESHOLD_CHARS) continue;
    if (i < lastAssistantIdx) {
      staleIndices.push(i);
    }
  }

  if (staleIndices.length === 0) return messages;

  // Compress all stale results in parallel (each is independent)
  const compressed = await Promise.all(
    staleIndices.map((i) => compressToolResult(messages[i].content as string)),
  );

  for (let j = 0; j < staleIndices.length; j++) {
    const i = staleIndices[j];
    messages[i] = {
      ...messages[i],
      content: `[Compressed] ${compressed[j]}`,
    };
  }

  const method = isLocalSummarizerReady() ? "LLM" : "truncation";
  log.info(`aged ${staleIndices.length} stale tool result(s) via ${method}`);
  return messages;
}
