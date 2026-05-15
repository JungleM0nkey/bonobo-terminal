import type { ChatSseEvent } from "@bonobo/shared-schemas";
import type { SSECallbacks } from "./types.js";

/**
 * Dispatch one validated SSE event to the matching callback. Returns true
 * if the caller should terminate the read loop (currently only `error`).
 */
export function dispatchSseEvent(event: ChatSseEvent, callbacks: SSECallbacks): boolean {
  switch (event.type) {
    case "tools":
      callbacks.onTools(event.names);
      return false;
    case "thinking":
      callbacks.onThinking(event.content);
      return false;
    case "content":
      callbacks.onToken(event.content);
      return false;
    case "tool_result":
      callbacks.onToolResult({
        tool_call_id: event.tool_call_id,
        result:
          typeof event.result === "string"
            ? event.result
            : {
                content: event.result.content,
                status: event.result.status,
                toolCallId: event.result.toolCallId ?? event.tool_call_id,
              },
      });
      return false;
    case "tool_executing":
      callbacks.onToolExecuting?.({
        tool_call_id: event.tool_call_id,
        name: event.name,
        status: event.status,
      });
      return false;
    case "content_rollback":
      callbacks.onContentRollback?.(event.chars);
      return false;
    case "tool_calls":
      callbacks.onToolCalls?.(
        event.calls.map((c) => ({ id: c.id, name: c.name, arguments: c.arguments })),
      );
      return false;
    case "tool_call_delta":
      callbacks.onToolCallArgDelta?.({
        tool_call_id: event.tool_call_id,
        name: event.name,
        arg: event.arg,
        partial: event.partial,
      });
      return false;
    case "usage":
      callbacks.onUsage?.({
        prompt_tokens: event.usage.prompt_tokens,
        completion_tokens: event.usage.completion_tokens,
        total_tokens: event.usage.total_tokens,
      });
      return false;
    case "round_usage":
      callbacks.onRoundUsage?.({
        round: event.round,
        promptTokens: event.promptTokens,
        completionTokens: event.completionTokens,
        ms: event.ms,
      });
      return false;
    case "fallback":
      callbacks.onFallback?.({
        from: event.from,
        reason: event.reason,
        retryAfter: event.retryAfter ?? null,
      });
      return false;
    case "rate_limit":
      callbacks.onRateLimit?.({
        error: event.error,
        retryAfter: event.retryAfter ?? null,
      });
      return false;
    case "auth_error":
      callbacks.onAuthError?.({ error: event.error, status: event.status });
      return false;
    case "stream_warning":
      callbacks.onStreamWarning?.({
        tier: event.tier,
        silentMs: event.silentMs,
        message: event.message,
      });
      return false;
    case "install_progress":
      callbacks.onInstallProgress?.({
        runId: event.runId,
        phase: event.phase,
        bytesDone: event.bytesDone ?? null,
        bytesTotal: event.bytesTotal ?? null,
        message: event.message,
        candidates: event.candidates,
      });
      return false;
    case "error":
      callbacks.onError(new Error(event.error || "Unknown LLM error"));
      return true;
    case "max_rounds_hit":
      callbacks.onMaxRoundsHit?.({
        roundsUsed: event.roundsUsed,
        toolCallsCompleted: event.toolCallsCompleted,
        hadPendingToolCalls: event.hadPendingToolCalls,
        contentLength: event.contentLength,
      });
      return false;
    default: {
      // Exhaustiveness guard — adding a new variant in shared/chatStream.ts
      // makes this branch a TS error until handled above.
      const _exhaustive: never = event;
      void _exhaustive;
      return false;
    }
  }
}
