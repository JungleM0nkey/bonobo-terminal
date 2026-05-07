/**
 * prep/requestHelpers.ts
 *
 * Pure helpers for request lifecycle:
 *   - isConnectionError()       — classify connection-level failures
 *   - estimateFallbackUsage()   — estimate token usage when the API omits counts
 *   - finalizeStream()          — emit usage + [DONE] + fire-and-forget memory extraction
 */

import { LLMError } from "../../llama/index.js";
import { emitChatEvent } from "../sseEmitter.js";
import { trackedTask } from "../../../utils/trackedTask.js";
import { endRequest } from "../../telemetryCollector.js";
import type { startRequest } from "../../telemetryCollector.js";
import { extractAndSaveMemories } from "../../knowledge/memoryExtractor.js";

/** Check if an error is a connection-level failure (not an LLM API error). */
export function isConnectionError(err: unknown, rawMsg: string): boolean {
  return (
    !(err instanceof LLMError) &&
    /fetch failed|unable to connect|econnrefused|network|timeout|socket.*closed|connection.*reset/i.test(rawMsg)
  );
}

/** Estimate fallback usage when the API doesn't provide token counts. */
export function estimateFallbackUsage(
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
  totalContentChars: number,
): void {
  if (usage.total_tokens === 0 && totalContentChars > 0) {
    usage.completion_tokens = Math.ceil(totalContentChars / 4);
    usage.total_tokens = usage.completion_tokens;
  }
}

/**
 * Finalize the SSE stream: emit usage, [DONE], and fire-and-forget memory extraction.
 * Consolidates the 3 duplicated exit paths that were previously in orchestrateChat.
 */
export async function finalizeStream(params: {
  accumulatedUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  totalContentChars: number;
  reqTelemetry: ReturnType<typeof startRequest>;
  writeSSE: (data: string) => Promise<void>;
  userMessage: string;
  finalAssistantContent: string;
  conversationId: string;
}): Promise<void> {
  estimateFallbackUsage(params.accumulatedUsage, params.totalContentChars);
  endRequest(params.reqTelemetry);
  if (params.accumulatedUsage.total_tokens > 0) {
    await emitChatEvent(params.writeSSE, {
      type: "usage",
      usage: params.accumulatedUsage,
    });
  }
  await params.writeSSE("[DONE]");
  // Post-hoc memory extraction (fire-and-forget, never blocks response)
  if (params.userMessage && params.finalAssistantContent) {
    trackedTask(
      extractAndSaveMemories(
        params.userMessage,
        params.finalAssistantContent,
        params.conversationId,
      ),
      "memory:extract",
    );
  }
}
