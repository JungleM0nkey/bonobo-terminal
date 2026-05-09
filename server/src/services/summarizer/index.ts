/**
 * Public summarizer API. Combines all tiers:
 *   Tier 0: Local Granite 4.0 350M (~100ms, for short inputs)
 *   Tier 1: melmbox Qwen3-8B (~1-3s warm)
 *   Tier 2 (compaction-only): Local 9B via ik_llama.cpp
 *
 * Used by smartTrimMessages to compress old conversation turns into a concise
 * summary instead of silently dropping them.
 *
 * Degrades gracefully: returns null when unreachable.
 */

import type { ChatMessage } from "../../types/index.js";
import {
  LOCAL_SUMMARIZER_MAX_INPUT_CHARS,
  isLocalSummarizerReady,
  summarizeLocal350M,
} from "./localGranite.js";
import { melmboxClient } from "./melmboxQwen.js";

export {
  LOCAL_SUMMARIZER_MAX_INPUT_CHARS,
  getLocalSummarizerModel,
  initLocalSummarizer,
  isLocalSummarizerReady,
  reloadLocalSummarizer,
  shutdownLocalSummarizer,
  summarizeLocal350M,
  unloadLocalSummarizer,
} from "./localGranite.js";

export { summarizeLocal } from "./localLlama.js";

/**
 * Summarize a list of old conversation messages into a compact text.
 * Returns null if the summarizer is unreachable or fails.
 */
export async function summarizeMessages(
  messages: ChatMessage[],
): Promise<string | null> {
  return melmboxClient.summarize(messages);
}

/**
 * Summarize arbitrary text with a custom prompt.
 *
 * Fallback chain:
 *   Tier 0: Local Granite 4.0 350M (~100ms, for short inputs)
 *   Tier 1: melmbox Qwen3-8B (~1-3s warm)
 *
 * Returns null if all tiers fail.
 */
export async function summarizeText(
  text: string,
  prompt: string,
  maxTokens?: number,
): Promise<string | null> {
  // Tier 0: local Granite 350M (fast, for short inputs)
  if (isLocalSummarizerReady() && text.length <= LOCAL_SUMMARIZER_MAX_INPUT_CHARS) {
    const local = await summarizeLocal350M(text, prompt, maxTokens);
    if (local) return local;
  }

  // Tier 1: melmbox Qwen3-8B
  return melmboxClient.summarizeText(text, prompt, maxTokens);
}

/** Check if the summarizer service is reachable. */
export async function isSummarizerAvailable(): Promise<boolean> {
  return melmboxClient.isAvailable("/v1/models");
}
