import type { ChatMessage } from "../../types/chat";
import { getAuthToken } from "../api";
import { emitAuthRequired } from "../../utils/events.js";
import { serializeHistory } from "./serialization.js";
import { readSSEStream } from "./sseReader.js";
import type { SSECallbacks } from "./types.js";

/**
 * Common post-fetch handling: 401 routing, error-message extraction, body
 * reader extraction, and SSE consumption. Used by both streamChat and
 * streamChatWithFile so the auth/error contract stays in one place.
 */
async function consumeSseResponse(
  response: Response,
  callbacks: SSECallbacks,
  signal: AbortSignal | undefined,
  defaultErrorPrefix: string,
): Promise<void> {
  if (!response.ok) {
    if (response.status === 401) {
      emitAuthRequired();
    }
    let errorMsg = `${defaultErrorPrefix}: ${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (body?.error) errorMsg = body.error;
    } catch {
      /* fall back to default */
    }
    throw new Error(errorMsg);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response body");

  await readSSEStream(reader, callbacks, signal);
}

export async function streamChat(
  message: string,
  conversationId: string,
  history: ChatMessage[],
  model: string,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
  projectId?: string,
  planMode?: boolean,
  maxRounds?: number,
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
      ...(typeof maxRounds === "number" ? { maxRounds } : {}),
    }),
    signal,
  });

  await consumeSseResponse(response, callbacks, signal, "Chat request failed");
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
  planMode?: boolean,
  maxRounds?: number,
): Promise<void> {
  const token = getAuthToken();
  const formData = new FormData();
  formData.append("message", message);
  formData.append("conversationId", conversationId);
  formData.append("file", file);
  if (model) formData.append("model", model);
  formData.append("history", JSON.stringify(serializeHistory(history)));
  if (planMode) formData.append("planMode", "true");
  if (typeof maxRounds === "number") formData.append("maxRounds", String(maxRounds));

  const response = await fetch("/api/chat/upload", {
    method: "POST",
    headers: {
      // Do NOT set Content-Type — browser sets multipart boundary automatically.
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: formData,
    signal,
  });

  await consumeSseResponse(response, callbacks, signal, "Chat upload failed");
}
