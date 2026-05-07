import { ChatSseEventSchema } from "@bonobo/shared-schemas";
import { dispatchSseEvent } from "./dispatcher.js";
import type { SSECallbacks } from "./types.js";

/**
 * Client-side stale detection: if no chunk arrives in 180s, treat as a dead
 * stream. Set high to accommodate long-running tool ops (e.g. ComfyUI startup
 * takes 90-150s with progress heartbeats every ~15s).
 */
const STALE_TIMEOUT_MS = 180_000;

/** `reader.read()` racing a stale-stream timer. */
async function readWithStaleTimeout<T>(
  reader: ReadableStreamDefaultReader<T>,
): Promise<ReadableStreamReadResult<T>> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const staleTimer = new Promise<never>((_, reject) => {
    timerId = setTimeout(
      () => reject(new Error("No data from server for 180s — stream may be dead")),
      STALE_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([reader.read(), staleTimer]);
  } finally {
    if (timerId != null) clearTimeout(timerId);
  }
}

/** Parse one SSE `data:` payload + dispatch. Returns true to terminate the loop. */
function processDataLine(data: string, callbacks: SSECallbacks): "done" | "stop" | "continue" {
  if (data === "[DONE]") {
    callbacks.onDone();
    return "done";
  }

  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch (e) {
    console.debug("[chatService] malformed SSE JSON:", e);
    return "continue";
  }

  const parsed = ChatSseEventSchema.safeParse(raw);
  if (!parsed.success) {
    // Drift signal — log in the same shape as backend egress drift
    // (see server/src/lib/jsonValidated.ts). Drop the unknown event
    // rather than silently rendering it.
    const evType =
      raw && typeof raw === "object" && raw !== null && "type" in raw
        ? (raw as { type: unknown }).type
        : undefined;
    console.warn(
      JSON.stringify({
        event: "schema-drift",
        endpoint: "/api/chat",
        direction: "sse",
        eventType: evType,
        issues: parsed.error.issues,
      }),
    );
    return "continue";
  }

  return dispatchSseEvent(parsed.data, callbacks) ? "stop" : "continue";
}

export async function readSSEStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await readWithStaleTimeout(reader);
      } catch (staleErr) {
        callbacks.onError(staleErr instanceof Error ? staleErr : new Error(String(staleErr)));
        return;
      }
      const { done, value } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const verdict = processDataLine(line.slice(6).trim(), callbacks);
        if (verdict === "done" || verdict === "stop") return;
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
