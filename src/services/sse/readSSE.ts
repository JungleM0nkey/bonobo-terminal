/**
 * Canonical SSE-consumption helper.
 *
 * Centralises the `try { while (true) reader.read() } finally { reader.cancel(); reader.releaseLock(); }`
 * pattern so all SSE consumers in the frontend share the same lifecycle.
 * Without the finally cancel, aborted streams leak TCP connections and the
 * browser eventually hits its per-origin connection limit.
 *
 * Lower-level than `src/services/chat/sseReader.ts`: this helper deals with raw
 * SSE frames (`event:`, `data:`, comments) and yields each event to the caller
 * via a single `onEvent(name, data)` callback. Callers parse the data string
 * (JSON or otherwise) however they like.
 *
 * Multi-line `data:` payloads are joined with `\n` per the SSE spec. Lines
 * starting with `:` are treated as comments and skipped. Heartbeat filtering
 * is the caller's responsibility (`if (name === "heartbeat") return;`).
 *
 * @returns
 *   - `"done"`     — server cleanly closed the stream (reader returned `done`)
 *   - `"aborted"`  — `signal` was aborted (or the underlying fetch aborted)
 *   - throws on any other error so the caller can react (retry, fallback…)
 */
export type SSEReadResult = "done" | "aborted";

export interface ReadSSEOptions {
  /** Optional abort signal — used to suppress AbortError as a thrown error. */
  signal?: AbortSignal;
}

export async function readSSE(
  response: Response,
  onEvent: (eventName: string, data: string) => void,
  options: ReadSSEOptions = {},
): Promise<SSEReadResult> {
  if (!response.body) {
    throw new Error("readSSE: response has no body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const { signal } = options;

  try {
    while (true) {
      if (signal?.aborted) return "aborted";

      // Infer chunk type from reader.read() — DOM lib names differ across TS versions.
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal?.aborted) return "aborted";
        if ((err as { name?: string }).name === "AbortError") return "aborted";
        throw err;
      }
      const { done, value } = chunk;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        let eventName = "message";
        const dataLines: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith(":")) continue; // comment
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            // Per the SSE spec the value starts after `data:` plus an optional
            // single space. Many of our producers emit `data: <json>` so we
            // trim to be permissive.
            dataLines.push(line.slice(5).trimStart());
          }
        }
        if (dataLines.length === 0) continue;
        onEvent(eventName, dataLines.join("\n"));
      }
    }

    return "done";
  } finally {
    // Always release the reader to free the underlying HTTP connection.
    // Without this, aborted streams leak TCP connections and the browser
    // hits its per-origin connection limit after ~6 leaked streams.
    await reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      /* already released — fine */
    }
  }
}
