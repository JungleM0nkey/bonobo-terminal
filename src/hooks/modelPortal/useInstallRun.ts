/**
 * Subscribes to /api/install-runs/:id/sse and returns the latest InstallRun
 * snapshot. Uses fetch + manual SSE parse (mirrors useKnowledgeMapStream)
 * because EventSource cannot send Authorization headers and the server's
 * auth middleware does not honor `?token=` outside `/api/media/`.
 *
 * Falls back to polling if the stream errors repeatedly.
 */

import { useEffect, useState } from "react";
import { getAuthToken } from "../../services/api.js";
import { fetchInstallRun, type InstallRun } from "../../services/installRunsApi.js";

const SSE_PATH = (id: string) => `/api/install-runs/${id}/sse`;
const POLL_INTERVAL_MS = 2_000;
const SSE_FAILURE_THRESHOLD = 3;

export interface UseInstallRunResult {
  run: InstallRun | null;
  error: Error | null;
  bytesDone: number | null;
  bytesTotal: number | null;
}

export function useInstallRun(runId: string | null): UseInstallRunResult {
  const [run, setRun] = useState<InstallRun | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [bytes, setBytes] = useState<{ done: number | null; total: number | null }>({
    done: null,
    total: null,
  });

  useEffect(() => {
    if (!runId) {
      setRun(null);
      return;
    }
    let cancelled = false;
    let pollHandle: ReturnType<typeof setInterval> | null = null;
    let sseFailures = 0;
    const ctrl = new AbortController();

    const refetch = () => {
      if (cancelled) return;
      fetchInstallRun(runId)
        .then((r) => {
          if (!cancelled) setRun(r);
        })
        .catch((e) => {
          if (!cancelled) setError(e as Error);
        });
    };

    const startPolling = () => {
      if (pollHandle) return;
      pollHandle = setInterval(refetch, POLL_INTERVAL_MS);
    };

    const handleEvent = (eventName: string, data: string) => {
      if (eventName === "snapshot") {
        try {
          setRun(JSON.parse(data) as InstallRun);
        } catch {
          /* ignore malformed payload */
        }
        return;
      }
      if (eventName === "progress") {
        try {
          const ev = JSON.parse(data) as { bytesDone: number; bytesTotal: number };
          setBytes({ done: ev.bytesDone, total: ev.bytesTotal });
        } catch {
          /* ignore */
        }
        return;
      }
      if (eventName === "phase" || eventName === "done") {
        refetch();
      }
    };

    const connectStream = async () => {
      try {
        const token = getAuthToken();
        const res = await fetch(SSE_PATH(runId), {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";

          for (const block of blocks) {
            let eventName = "message";
            const dataLines: string[] = [];
            for (const line of block.split("\n")) {
              if (line.startsWith(":")) continue;
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;
            handleEvent(eventName, dataLines.join("\n"));
          }
        }
      } catch (err) {
        if (cancelled) return;
        if ((err as { name?: string }).name === "AbortError") return;
        sseFailures++;
        if (sseFailures >= SSE_FAILURE_THRESHOLD) startPolling();
      }
    };

    refetch();
    void connectStream();

    return () => {
      cancelled = true;
      ctrl.abort();
      if (pollHandle) clearInterval(pollHandle);
    };
  }, [runId]);

  return { run, error, bytesDone: bytes.done, bytesTotal: bytes.total };
}
