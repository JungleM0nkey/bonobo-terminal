/**
 * Query Expander — generates variant search queries using the local
 * Granite 4.0 350M model to improve research coverage.
 *
 * When the "web-research" task pattern fires, this service takes the
 * user's message and generates 2-3 alternative search queries that
 * approach the topic from different angles. The queries are injected
 * as a hint in the user message context — the main model decides
 * which ones to use.
 *
 * Uses the same local Ollama instance and model as localSummarizerService
 * (Granite 4.0 350M, ~100ms latency, CPU-only, zero GPU contention).
 *
 * Falls back gracefully: returns null when the local model is unavailable.
 */

import {
  summarizeLocal350M,
  isLocalSummarizerReady,
} from "./localSummarizerService.js";
import { stripThinkingBlock } from "../utils/stripThinking.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("query-expander");

/** Max time to wait for query generation. Must be fast — runs in the
 *  pre-orchestration path before the first LLM round. */
const EXPAND_TIMEOUT_MS = 500;

/** Minimum message length to bother expanding. Very short messages
 *  produce poor expansions. */
const MIN_MESSAGE_LENGTH = 15;

const EXPAND_PROMPT =
  "Generate 2-3 different web search queries for the topic below. " +
  "Vary the angle: try an official/authoritative source query, a comparison query, and a specific-detail query. " +
  "Output ONLY the queries, one per line, no numbering or bullets.";

/**
 * Generate expanded search queries for a research message.
 *
 * Returns an array of 2-3 alternative search queries, or null if
 * the local model is unavailable or the message is too short.
 *
 * Latency: ~100-200ms when Granite 350M is warm, 0ms when unavailable.
 */
export async function expandSearchQueries(
  message: string,
): Promise<string[] | null> {
  if (!isLocalSummarizerReady()) return null;
  if (message.length < MIN_MESSAGE_LENGTH) return null;

  try {
    const raw = await Promise.race([
      summarizeLocal350M(message, EXPAND_PROMPT, 150),
      new Promise<null>((r) => setTimeout(() => r(null), EXPAND_TIMEOUT_MS)),
    ]);

    if (!raw) return null;

    const cleaned = stripThinkingBlock(raw);
    if (!cleaned) return null;

    // Parse: one query per line, filter empty/too-short lines and preamble
    const queries = cleaned
      .split("\n")
      .map((line) => line.replace(/^\d+[\.\)]\s*/, "").replace(/^[-*]\s*/, "").trim())
      .filter((line) =>
        line.length >= 8 &&
        line.length <= 200 &&
        // Filter out preamble lines from the 350M model
        !line.startsWith("Here are") &&
        !line.startsWith("Sure") &&
        !line.startsWith("I'd") &&
        !line.includes("web search queries") &&
        !line.includes("search queries for"),
      );

    if (queries.length === 0) return null;

    // Cap at 3 queries
    const result = queries.slice(0, 3);
    log.info(`expanded "${message.slice(0, 60)}..." → ${result.length} queries`);
    return result;
  } catch (err) {
    log.debug(`expansion failed: ${err}`);
    return null;
  }
}

/**
 * Format expanded queries as a hint string for injection into user context.
 * Returns null if no queries were generated.
 */
export function formatQueryHints(queries: string[]): string {
  return (
    "\n\n[Research hints — consider using these search queries for broader coverage:\n" +
    queries.map((q) => `- ${q}`).join("\n") +
    "]"
  );
}
