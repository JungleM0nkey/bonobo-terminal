/**
 * Public summarizer API. Combines all tiers:
 *   Tier 0: Local Granite 4.0 350M (~100ms, for short inputs)
 *   Tier 1: Bound "summarize" capability (resolver — typically melmbox Qwen3-8B)
 *   Tier 2 (compaction-only): Local 9B via ik_llama.cpp (see localLlama.ts)
 *
 * Used by smartTrimMessages to compress old conversation turns into a concise
 * summary instead of silently dropping them.
 *
 * Degrades gracefully: returns null when unreachable / unbound / on error.
 *
 * Migration note (Phase C, 2026-05-13): the previous melmbox-specific client
 * (`melmboxQwen.ts`) has been deleted. Tier 1 is now routed through the
 * capability resolver's bound "summarize" client (typically the ollama provider
 * pointed at melmbox via env-bootstrap). Behavior is identical on the dev box.
 */

import type { ChatMessage } from "../../types/index.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import type { Resolver } from "../capabilities/resolver.js";
import { SUMMARIZE_PROMPT, formatRole } from "./prompts.js";
import {
  LOCAL_SUMMARIZER_MAX_INPUT_CHARS,
  isLocalSummarizerReady,
  summarizeLocal350M,
} from "./localGranite.js";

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

const log = createLogger("summarizer");

const SUMMARIZE_MAX_TOKENS = 768;
const SUMMARIZE_TEMPERATURE = 0.3;
const TRANSCRIPT_LINE_LIMIT = 2000;

let resolverInstance: Resolver | null = null;

/** Install (or clear) the capability resolver. Called from bootstrap once the
 *  capability subsystem is initialized. Tests use this to inject a fixture. */
export function setSummarizerResolver(r: Resolver | null): void {
  resolverInstance = r;
}

/**
 * Summarize a list of old conversation messages into a compact text.
 * Returns null if the summarizer is unbound, unreachable, or fails.
 */
export async function summarizeMessages(
  messages: ChatMessage[],
): Promise<string | null> {
  if (messages.length === 0) return null;
  const client = resolverInstance?.tryGetClient("summarize");
  if (!client) return null;

  // Format messages into a readable transcript for the summarizer.
  const transcript = messages
    .map((m) => {
      const content =
        typeof m.content === "string"
          ? m.content
          : m.content
            ? JSON.stringify(m.content)
            : "";
      const truncated =
        content.length > TRANSCRIPT_LINE_LIMIT
          ? content.slice(0, TRANSCRIPT_LINE_LIMIT) + "..."
          : content;
      return `[${formatRole(m)}]: ${truncated}`;
    })
    .join("\n");

  try {
    const raw = await client.summarize(
      [
        { role: "system", content: SUMMARIZE_PROMPT },
        {
          role: "user",
          content: `<transcript>\n${transcript}\n</transcript>`,
        },
      ],
      { maxTokens: SUMMARIZE_MAX_TOKENS, temperature: SUMMARIZE_TEMPERATURE },
    );
    const summary = stripThinkingBlock((raw ?? "").trim());
    return summary || null;
  } catch (err) {
    log.warn(`summarizeMessages failed: ${getErrorMessage(err)}`);
    return null;
  }
}

/**
 * Summarize arbitrary text with a custom prompt.
 *
 * Fallback chain:
 *   Tier 0: Local Granite 4.0 350M (~100ms, for short inputs)
 *   Tier 1: Bound "summarize" capability via the resolver
 *
 * Returns null if all tiers fail / are unavailable.
 */
export async function summarizeText(
  text: string,
  prompt: string,
  maxTokens?: number,
): Promise<string | null> {
  // Tier 0: local Granite 350M (fast, for short inputs)
  if (
    isLocalSummarizerReady() &&
    text.length <= LOCAL_SUMMARIZER_MAX_INPUT_CHARS
  ) {
    const local = await summarizeLocal350M(text, prompt, maxTokens);
    if (local) return local;
  }

  // Tier 1: bound "summarize" capability (typically melmbox Qwen3-8B).
  const client = resolverInstance?.tryGetClient("summarize");
  if (!client) return null;
  try {
    const raw = await client.summarize(
      [
        { role: "system", content: prompt + " /no_think" },
        { role: "user", content: text },
      ],
      {
        maxTokens: maxTokens ?? SUMMARIZE_MAX_TOKENS,
        temperature: 0.1,
      },
    );
    const summary = stripThinkingBlock((raw ?? "").trim());
    return summary || null;
  } catch (err) {
    log.warn(`summarizeText failed: ${getErrorMessage(err)}`);
    return null;
  }
}

/** Check if the summarizer capability is bound to a resolver client. */
export async function isSummarizerAvailable(): Promise<boolean> {
  return resolverInstance?.tryGetClient("summarize") != null;
}
