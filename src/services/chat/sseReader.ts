import { ChatSseEventSchema } from "@bonobo/shared-schemas";
import { dispatchSseEvent } from "./dispatcher.js";
import { createClientStallWatchdog } from "./clientStallWatchdog.js";
import type { SSECallbacks } from "./types.js";

/**
 * Phase B1 (2026-05-13): the single 180s timer became a two-tier ladder so
 * the UI can render a "still thinking" cue before the hard error chip.
 * Defaults sit one tier above the server-side thresholds so the SERVER
 * always fires first (its stream_warning event is more authoritative).
 *
 * - softMs default 35_000   — 5s grace past server's 30s soft warn
 * - hardMs default 200_000  — 20s grace past server's 180s abort
 */
const CLIENT_SOFT_MS = 35_000;
const CLIENT_HARD_MS = 200_000;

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
  // hardFired short-circuits the read loop after the hard tier triggers.
  // The watchdog itself only schedules; the reader is responsible for
  // surfacing the error and closing the stream.
  let hardFired = false;
  let hardSilentMs = 0;
  const watchdog = createClientStallWatchdog(
    { softMs: CLIENT_SOFT_MS, hardMs: CLIENT_HARD_MS },
    {
      onSoftWarn: (silentMs) => callbacks.onClientStallWarning?.(silentMs),
      onHardError: (silentMs) => { hardFired = true; hardSilentMs = silentMs; },
    },
  );

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (hardFired) {
        callbacks.onError(
          new Error(`No data from server for ${Math.round(hardSilentMs / 1000)}s — stream may be dead`),
        );
        return;
      }
      if (done) break;
      watchdog.noteActivity();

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
    watchdog.dispose();
    // Always release the reader to free the underlying HTTP connection.
    // Without this, aborted streams leak TCP connections and the browser
    // hits its per-origin connection limit after ~6 leaked streams.
    reader.cancel().catch(() => {});
  }
}
