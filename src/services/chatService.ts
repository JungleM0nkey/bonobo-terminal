import type { ChatMessage, ContentPart } from "../types/chat";
import { getAuthToken } from "./api";
import { emitAuthRequired } from "../utils/events.js";

/** Strip base64 data URLs from ContentPart[] to avoid re-sending ~1.3MB per image on every request. */
function stripDataUrls(parts: ContentPart[]): ContentPart[] {
  return parts.map((p) => {
    if (p.type === "image_url" && p.image_url.url.startsWith("data:")) {
      return { type: "text", text: "[Image was attached to this message]" };
    }
    return p;
  });
}

interface SSECallbacks {
  onToken: (token: string) => void;
  onThinking: (token: string) => void;
  onTools: (names: string[]) => void;
  onToolResult: (data: { tool_call_id: string; result: string | { content: string; status: string; toolCallId: string } }) => void;
  onToolCalls?: (calls: Array<{ id: string; name: string; arguments: unknown }>) => void;
  onToolExecuting?: (data: { tool_call_id: string; name: string; status?: string }) => void;
  /** Live partial value of an authored-content arg (write_file/exec_script/exec_tool_chain).
   *  Fires BEFORE the eventual `tool_calls` event — `name` lets the frontend
   *  create an eager placeholder so the live preview can render immediately.
   *  `partial` is the FULL accumulated value so far — frontend should replace, not concat. */
  onToolCallArgDelta?: (data: {
    tool_call_id: string;
    name: string;
    arg: "content" | "script" | "code";
    partial: string;
  }) => void;
  onUsage?: (usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }) => void;
  onFallback?: (data: { from: string; reason: string; retryAfter?: number | null }) => void;
  onContentRollback?: (chars: number) => void;
  onRateLimit?: (data: { error: string; retryAfter?: number | null }) => void;
  onAuthError?: (data: { error: string; status: number }) => void;
  onDone: () => void;
  onError: (error: Error) => void;
}

/** Serialize history for wire format — ContentPart[] messages become JSON string */
function serializeHistory(history: ChatMessage[]) {
  return history.map((m) => ({
    role: m.role,
    content: Array.isArray(m.content) ? JSON.stringify(stripDataUrls(m.content)) : m.content,
    tool_calls: m.tool_calls,
    tool_call_id: m.tool_call_id,
  }));
}

async function readSSEStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  callbacks: SSECallbacks,
  signal?: AbortSignal
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  /** Client-side stale detection: if no chunk arrives in 180s, treat as dead stream.
   *  Set to 180s to accommodate long-running tool operations (e.g. ComfyUI startup
   *  takes 90-150s with progress heartbeats every ~15s). */
  const STALE_TIMEOUT_MS = 180_000;

  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      let staleTimerId: ReturnType<typeof setTimeout> | undefined;
      const staleTimer = new Promise<never>((_, reject) => {
        staleTimerId = setTimeout(
          () => reject(new Error("No data from server for 180s — stream may be dead")),
          STALE_TIMEOUT_MS
        );
      });
      try {
        readResult = await Promise.race([reader.read(), staleTimer]);
      } catch (staleErr) {
        callbacks.onError(staleErr instanceof Error ? staleErr : new Error(String(staleErr)));
        return;
      } finally {
        if (staleTimerId != null) clearTimeout(staleTimerId);
      }
      const { done, value } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;

        const data = line.slice(6).trim();
        if (data === "[DONE]") {
          callbacks.onDone();
          return;
        }

        try {
          const parsed = JSON.parse(data);

          if (parsed.type === "tools") {
            callbacks.onTools(parsed.names);
            continue;
          }

          if (parsed.type === "thinking") {
            callbacks.onThinking(parsed.content);
            continue;
          }

          if (parsed.type === "content") {
            callbacks.onToken(parsed.content);
            continue;
          }

          if (parsed.type === "tool_result") {
            callbacks.onToolResult({
              tool_call_id: parsed.tool_call_id,
              result: parsed.result,
            });
            continue;
          }

          if (parsed.type === "tool_executing") {
            callbacks.onToolExecuting?.({
              tool_call_id: parsed.tool_call_id,
              name: parsed.name,
              status: parsed.status,
            });
            continue;
          }

          if (parsed.type === "content_rollback") {
            callbacks.onContentRollback?.(parsed.chars);
            continue;
          }

          if (parsed.type === "tool_calls") {
            callbacks.onToolCalls?.(parsed.calls);
            continue;
          }

          if (parsed.type === "tool_call_delta") {
            callbacks.onToolCallArgDelta?.({
              tool_call_id: parsed.tool_call_id,
              name: parsed.name,
              arg: parsed.arg,
              partial: parsed.partial,
            });
            continue;
          }

          if (parsed.type === "usage") {
            callbacks.onUsage?.(parsed.usage);
            continue;
          }

          if (parsed.type === "fallback") {
            callbacks.onFallback?.({
              from: parsed.from,
              reason: parsed.reason,
              retryAfter: parsed.retryAfter,
            });
            continue;
          }

          if (parsed.type === "rate_limit") {
            callbacks.onRateLimit?.({
              error: parsed.error,
              retryAfter: parsed.retryAfter,
            });
            continue;
          }

          if (parsed.type === "auth_error") {
            callbacks.onAuthError?.({
              error: parsed.error ?? "Authentication failed",
              status: parsed.status ?? 401,
            });
            continue;
          }

          if (parsed.type === "error") {
            callbacks.onError(new Error(parsed.error ?? "Unknown LLM error"));
            return;
          }
        } catch (e) {
          console.debug("[chatService] malformed SSE JSON:", e);
        }
      }
    }

    callbacks.onDone();
  } catch (err) {
    if (signal?.aborted) {
      callbacks.onDone();
      return;
    }
    callbacks.onError(err instanceof Error ? err : new Error(String(err)));
  } finally {
    // Always release the reader to free the underlying HTTP connection.
    // Without this, aborted streams leak TCP connections and the browser
    // hits its per-origin connection limit after ~6 leaked streams.
    reader.cancel().catch(() => {});
  }
}

export async function streamChat(
  message: string,
  conversationId: string,
  history: ChatMessage[],
  model: string,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
  projectId?: string,
  planMode?: boolean
): Promise<void> {
  const token = getAuthToken();
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      message,
      conversationId,
      model: model || undefined,
      history: serializeHistory(history),
      ...(projectId ? { projectId } : {}),
      ...(planMode ? { planMode: true } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    if (response.status === 401) {
      emitAuthRequired();
    }
    throw new Error(`Chat request failed: ${response.status} ${response.statusText}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("No response body");
  }

  await readSSEStream(reader, callbacks, signal);
}

/**
 * Stream chat with a file attachment (vision).
 * Sends multipart FormData to POST /api/chat/upload, then reads SSE stream.
 */
export async function streamChatWithFile(
  message: string,
  conversationId: string,
  history: ChatMessage[],
  model: string,
  file: File,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
  planMode?: boolean
): Promise<void> {
  const token = getAuthToken();
  const formData = new FormData();
  formData.append("message", message);
  formData.append("conversationId", conversationId);
  formData.append("file", file);
  if (model) formData.append("model", model);
  formData.append("history", JSON.stringify(serializeHistory(history)));
  if (planMode) formData.append("planMode", "true");

  const response = await fetch("/api/chat/upload", {
    method: "POST",
    headers: {
      // Do NOT set Content-Type — browser sets multipart boundary automatically
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: formData,
    signal,
  });

  if (!response.ok) {
    if (response.status === 401) {
      emitAuthRequired();
    }
    // Try to extract server error message for user-friendly display
    let errorMsg = `Chat upload failed: ${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (body.error) errorMsg = body.error;
    } catch { /* use default */ }
    throw new Error(errorMsg);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("No response body");
  }

  await readSSEStream(reader, callbacks, signal);
}
