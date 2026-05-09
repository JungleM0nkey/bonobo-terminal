/**
 * Local 9B summarizer — uses the running ik_llama.cpp instance during
 * compaction mode (when the LLM slot is free between chat rounds).
 */

import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { LLM_BASE_URL } from "../llama/index.js";

const LOCAL_SUMMARIZE_TIMEOUT_MS = 3_000;

/**
 * Summarize text using the local 9B model via ik_llama.cpp.
 * Only works when llama-server is running AND in compaction mode (slot free).
 * Returns null if preconditions are not met, the request fails, or the
 * response is truncated.
 *
 * Uses lazy import for llamaManager to avoid circular dependency:
 * llamaManager -> orchestrator -> summarizerService -> llamaManager
 */
export async function summarizeLocal(
  text: string,
  prompt: string,
  maxTokens: number = 256,
): Promise<string | null> {
  // Lazy import to break circular dependency chain
  const { llamaManager } = await import("../llama/index.js");
  if (llamaManager.status !== "running") return null;

  // Compaction flag is a standalone module -- no circular dependency concern
  const { isCompactionMode } = await import("../chat/shared/compactionFlag.js");
  if (!isCompactionMode()) return null;

  try {
    const res = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "local",
        messages: [
          { role: "system", content: prompt + " /no_think" },
          { role: "user", content: text },
        ],
        stream: false,
        temperature: 0.1,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(LOCAL_SUMMARIZE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{
        message?: { content?: string };
        finish_reason?: string;
      }>;
    };
    if (data.choices?.[0]?.finish_reason === "length") return null;
    const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
    const summary = stripThinkingBlock(raw);
    return summary || null;
  } catch {
    return null;
  }
}
