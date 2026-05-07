/**
 * Melmbox summarizer (Tier 1) — calls a secondary LLM on melmbox for
 * conversation summarization via Ollama's OpenAI-compatible chat completions
 * endpoint.
 */

import type { ChatMessage } from "../../types/index.js";
import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
import { SUMMARIZE_PROMPT, formatRole } from "./prompts.js";

const log = createLogger("summarizer");

const SUMMARIZER_BASE_URL =
  process.env.SUMMARIZER_BASE_URL ?? `http://${MELMBOX_HOST}:11434`;
const SUMMARIZER_MODEL =
  process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M";
const SUMMARIZER_TIMEOUT_MS =
  Number(process.env.SUMMARIZER_TIMEOUT_MS) || 15000;

class SummarizerServiceClient extends RemoteServiceClient {
  constructor() {
    super({
      name: "Summarizer",
      baseUrl: SUMMARIZER_BASE_URL,
      timeoutMs: SUMMARIZER_TIMEOUT_MS,
    });
  }

  /**
   * Summarize arbitrary text with a custom prompt via melmbox.
   * Simpler variant of summarize() that takes raw text instead of ChatMessage[].
   * Returns null if the summarizer is unreachable, fails, or the response is truncated.
   */
  async summarizeText(
    text: string,
    prompt: string,
    maxTokens: number = 768,
  ): Promise<string | null> {
    try {
      const res = await this.fetch("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: SUMMARIZER_MODEL,
          messages: [
            { role: "system", content: prompt + " /no_think" },
            { role: "user", content: text },
          ],
          stream: false,
          temperature: 0.1,
          max_tokens: maxTokens,
        }),
      });
      if (!res.ok) {
        log.warn(`summarizeText: server error ${res.status}`);
        return null;
      }
      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };
      if (data.choices?.[0]?.finish_reason === "length") {
        log.warn("summarizeText: truncated");
        return null;
      }
      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const summary = stripThinkingBlock(raw);
      return summary || null;
    } catch (err) {
      log.warn(
        `summarizeText failed: ${getErrorMessage(err)}`,
      );
      return null;
    }
  }

  /**
   * Summarize a list of old conversation messages into a compact text.
   * Returns null if the summarizer is unreachable or fails.
   */
  async summarize(messages: ChatMessage[]): Promise<string | null> {
    if (messages.length === 0) return null;

    // Format messages into a readable transcript for the summarizer
    const transcript = messages
      .map((m) => {
        const content =
          typeof m.content === "string"
            ? m.content
            : m.content
              ? JSON.stringify(m.content)
              : "";
        const truncated =
          content.length > 2000 ? content.slice(0, 2000) + "..." : content;
        return `[${formatRole(m)}]: ${truncated}`;
      })
      .join("\n");

    try {
      const res = await this.fetch("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: SUMMARIZER_MODEL,
          messages: [
            { role: "system", content: SUMMARIZE_PROMPT },
            { role: "user", content: `<transcript>\n${transcript}\n</transcript>` },
          ],
          stream: false,
          temperature: 0.3,
          max_tokens: 768,
        }),
      });

      if (!res.ok) {
        log.warn(`Server error ${res.status}`);
        return null;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };

      // Discard truncated responses — they're likely incomplete mid-sentence
      if (data.choices?.[0]?.finish_reason === "length") {
        log.warn("Response truncated (finish_reason=length), discarding");
        return null;
      }

      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const summary = stripThinkingBlock(raw);
      if (!summary) {
        log.warn("Empty response");
        return null;
      }

      return summary;
    } catch (err) {
      log.warn(`Failed: ${getErrorMessage(err)}`);
      return null;
    }
  }
}

/** Singleton instance. */
export const melmboxClient = new SummarizerServiceClient();
