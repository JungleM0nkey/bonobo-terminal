import { useEffect, useRef } from "react";
import { STREAM_RECONNECT_MS, SSE_READ_TIMEOUT_MS } from "../../config/timing";
import { apiFetch } from "../../services/api";
import { useUIStore } from "../../stores/uiStore.js";
import type { LlamaStatus } from "../../components/settings/models/modelPanelTypes";

/** Infer from reader.read() — DOM lib names differ across TS versions. */
type StreamChunk = Awaited<
  ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>
>;

/**
 * Race a reader.read() against a timeout so dead/stale connections
 * don't block the reconnect loop forever.
 */
function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<StreamChunk> {
  let timerId: ReturnType<typeof setTimeout>;
  return Promise.race([
    reader.read(),
    new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("SSE read timeout")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timerId));
}

/**
 * Subscribe to the llama status SSE stream with auto-reconnect.
 * Writes status directly to the Zustand store so all components can read it.
 */
export function useLlamaStatus(authToken: string | null) {
  const prevStatusRef = useRef<LlamaStatus>("stopped");
  const prevPresetRef = useRef<string | null>(null);
  // The first SSE snapshot delivers the *current* active preset, not a
  // change. Without this flag we'd bump `presetChangedSeq` on every fresh
  // mount (and on each StrictMode double-fire) just because prevPresetRef
  // started null — forcing every store subscriber to refetch at boot for
  // no reason.
  const presetInitializedRef = useRef(false);
  const setLlamaStatus = useUIStore((s) => s.setLlamaStatus);

  useEffect(() => {
    if (!authToken) return;
    const controller = new AbortController();

    (async () => {
      while (!controller.signal.aborted) {
        try {
          const res = await apiFetch("/api/llama/status/stream", {
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            await new Promise((r) => setTimeout(r, STREAM_RECONNECT_MS));
            continue;
          }
          const reader = res.body.getReader();
          try {
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { done, value } = await readWithTimeout(reader, SSE_READ_TIMEOUT_MS);
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                if (line.startsWith("data:")) {
                  try {
                    const payload = JSON.parse(line.slice(5).trim());
                    const newStatus = payload.status as LlamaStatus;
                    setLlamaStatus(newStatus, payload.error ?? null);
                    if (newStatus === "running" && prevStatusRef.current !== "running") {
                      useUIStore.getState().signalLlamaOnline();
                    }
                    // Notify globally on crash so users see it regardless of which tab is open
                    if (newStatus === "error" && prevStatusRef.current === "running") {
                      const errMsg = payload.error ?? "unknown error";
                      useUIStore.getState().showToast(`Model crashed: ${errMsg}`);
                    }
                    // Detect preset changes from other clients or backend-
                    // initiated swaps. Skip the very first snapshot — it's
                    // the initial state, not a change. Subsequent diffs
                    // (real swaps, reconnects after a backend-side preset
                    // change) still bump the signal counter normally.
                    if (payload.activePresetId && payload.activePresetId !== prevPresetRef.current) {
                      prevPresetRef.current = payload.activePresetId;
                      if (presetInitializedRef.current) {
                        useUIStore.getState().signalPresetChanged();
                      }
                      presetInitializedRef.current = true;
                    }
                    prevStatusRef.current = newStatus;
                  } catch (e) {
                    console.debug("[useLlamaStatus] SSE parse error:", e);
                  }
                }
              }
            }
          } finally {
            reader.cancel().catch(() => {});
          }
        } catch {
          if (controller.signal.aborted) break;
          await new Promise((r) => setTimeout(r, STREAM_RECONNECT_MS));
        }
      }
    })();

    return () => controller.abort();
  }, [authToken, setLlamaStatus]);
}
