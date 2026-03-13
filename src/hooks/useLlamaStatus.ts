import { useEffect, useRef, useState } from "react";
import { STREAM_RECONNECT_MS } from "../config/timing";
import { apiFetch } from "../services/api";
import type { LlamaStatus } from "../components/settings/modelPanelTypes";

/** Subscribe to the llama status SSE stream with auto-reconnect. */
export function useLlamaStatus(authToken: string | null) {
  const [status, setStatus] = useState<LlamaStatus>("stopped");
  const [error, setError] = useState<string | null>(null);
  const prevStatusRef = useRef<LlamaStatus>("stopped");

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
          const decoder = new TextDecoder();
          let buffer = "";
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (line.startsWith("data:")) {
                try {
                  const payload = JSON.parse(line.slice(5).trim());
                  const newStatus = payload.status as LlamaStatus;
                  setStatus(newStatus);
                  setError(payload.error ?? null);
                  if (newStatus === "running" && prevStatusRef.current !== "running") {
                    window.dispatchEvent(new CustomEvent("ta:llama-online"));
                  }
                  prevStatusRef.current = newStatus;
                } catch (e) {
                  console.debug("[useLlamaStatus] SSE parse error:", e);
                }
              }
            }
          }
        } catch {
          if (controller.signal.aborted) break;
          await new Promise((r) => setTimeout(r, STREAM_RECONNECT_MS));
        }
      }
    })();

    return () => controller.abort();
  }, [authToken]);

  return { llamaStatus: status, llamaError: error };
}
