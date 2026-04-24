/**
 * SSE subscription hook for the 2D knowledge map.
 *
 * Streams `snapshot` + `update` events from `/api/system/knowledge-map/subscribe`,
 * falls back to polling every 30s if the stream fails (network blip, server
 * restart). Named events are parsed from the raw SSE stream because
 * EventSource can't send Authorization headers — we use fetch + manual parse
 * mirroring the existing pattern in src/services/downloadService.ts.
 */
import { useCallback, useEffect, useState } from "react";
import { getAuthToken } from "../../services/api";
import {
  KnowledgeMapResponseSchema,
  type KnowledgeMapResponse,
} from "@bonobo/shared-schemas";

const ENDPOINT = "/api/system/knowledge-map/subscribe";
const FALLBACK_ENDPOINT = "/api/system/knowledge-map";
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const POLLING_INTERVAL_MS = 30_000;

export type StreamStatus = "connecting" | "live" | "polling" | "error";

export interface UseKnowledgeMapStreamResult {
  data: KnowledgeMapResponse | null;
  error: string | null;
  status: StreamStatus;
  refresh: () => void;
}

export function useKnowledgeMapStream(): UseKnowledgeMapStreamResult {
  const [data, setData] = useState<KnowledgeMapResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controllers = new Set<AbortController>();
    let pollingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = RECONNECT_BASE_MS;

    function handleRawPayload(raw: unknown) {
      const parsed = KnowledgeMapResponseSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(
          JSON.stringify({
            event: "schema-drift",
            endpoint: ENDPOINT,
            direction: "ingress",
            issues: parsed.error.issues.slice(0, 3),
          }),
        );
        setError("Schema drift — response doesn't match KnowledgeMapResponseSchema");
        return;
      }
      if (cancelled) return;
      setData(parsed.data);
      setError(null);
    }

    async function startPolling() {
      if (cancelled) return;
      setStatus("polling");
      const tick = async () => {
        if (cancelled) return;
        const ctrl = new AbortController();
        controllers.add(ctrl);
        try {
          const token = getAuthToken();
          const res = await fetch(FALLBACK_ENDPOINT, {
            headers: { Authorization: `Bearer ${token}` },
            signal: ctrl.signal,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          handleRawPayload(await res.json());
        } catch (err) {
          if (cancelled) return;
          if ((err as { name?: string }).name === "AbortError") return;
          setError(err instanceof Error ? err.message : "Fallback poll failed");
        } finally {
          controllers.delete(ctrl);
        }
      };
      await tick();
      pollingTimer = setInterval(() => { void tick(); }, POLLING_INTERVAL_MS);
    }

    function stopPolling() {
      if (pollingTimer) {
        clearInterval(pollingTimer);
        pollingTimer = null;
      }
    }

    async function connectStream() {
      if (cancelled) return;
      setStatus("connecting");
      const ctrl = new AbortController();
      controllers.add(ctrl);

      try {
        const token = getAuthToken();
        const res = await fetch(ENDPOINT, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }

        if (cancelled) return;
        setStatus("live");
        backoffMs = RECONNECT_BASE_MS; // reset on successful connect
        stopPolling();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "message";

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          // SSE events are separated by blank lines; within an event, each
          // line is either `event: X`, `data: Y`, or a `:` comment.
          const eventBlocks = buffer.split("\n\n");
          buffer = eventBlocks.pop() ?? "";

          for (const block of eventBlocks) {
            currentEvent = "message";
            const dataLines: string[] = [];
            for (const line of block.split("\n")) {
              if (line.startsWith(":")) continue; // comment
              if (line.startsWith("event:")) {
                currentEvent = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;
            if (currentEvent === "heartbeat") continue;
            try {
              const raw = JSON.parse(dataLines.join("\n"));
              handleRawPayload(raw);
            } catch (e) {
              console.debug("[knowledge-map] malformed SSE JSON:", e);
            }
          }
        }
      } catch (err) {
        if (cancelled) return;
        if ((err as { name?: string }).name === "AbortError") return;
        // Fall through to reconnect / fallback path.
      } finally {
        controllers.delete(ctrl);
      }

      if (cancelled) return;

      // Connection lost — start polling fallback and schedule reconnect.
      if (!pollingTimer) void startPolling();

      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectStream();
      }, backoffMs);
      backoffMs = Math.min(backoffMs * 2, RECONNECT_MAX_MS);
    }

    void connectStream();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopPolling();
      for (const ctrl of controllers) ctrl.abort();
      controllers.clear();
    };
  }, [refreshKey]);

  const refresh = useCallback(() => {
    setStatus("connecting");
    setRefreshKey((k) => k + 1);
  }, []);

  return { data, error, status, refresh };
}
