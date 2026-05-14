/**
 * Subscribes to /api/install-runs/:id/sse and returns the latest InstallRun
 * snapshot. Uses fetch + manual SSE parse (mirrors useKnowledgeMapStream)
 * because EventSource cannot send Authorization headers and the server's
 * auth middleware does not honor `?token=` outside `/api/media/`.
 *
 * Falls back to polling if the stream errors repeatedly.
 *
 * Reconnect strategy (Phase B2 of the memory-leak cleanup roadmap):
 *   - On clean server-close (read loop returns `"done"`) while the run is
 *     still mid-flight, retry the SSE connection with exponential backoff
 *     (1s, 2s, 4s — `RECONNECT_BACKOFFS_MS`). After all retries are
 *     exhausted, fall back to interval-based polling.
 *   - On error close, increment the failure counter and start polling once
 *     `SSE_FAILURE_THRESHOLD` is reached (existing behaviour, unchanged).
 */

import { useEffect, useState } from "react";
import { getAuthToken } from "../../services/api.js";
import { readSSE } from "../../services/sse/readSSE.js";
import { fetchInstallRun, type InstallRun } from "../../services/installRunsApi.js";

const SSE_PATH = (id: string) => `/api/install-runs/${id}/sse`;
const POLL_INTERVAL_MS = 2_000;
const SSE_FAILURE_THRESHOLD = 3;
/** Backoff schedule used after a clean server close before falling back to polling. */
const RECONNECT_BACKOFFS_MS = [1_000, 2_000, 4_000] as const;

// Phase C4 (2026-05-13): mirror `INSTALL_TERMINAL_PHASES` from shared so
// the SSE subscription closes promptly for halted-awaiting-clarification
// runs. Before this, the client kept polling forever for runs the server
// had already marked terminal.
import { INSTALL_TERMINAL_PHASES } from "@bonobo/shared-schemas";
const TERMINAL_STATUSES: ReadonlySet<InstallRun["status"]> = new Set(
  INSTALL_TERMINAL_PHASES,
);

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
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let sseFailures = 0;
    let latestStatus: InstallRun["status"] | null = null;
    const ctrl = new AbortController();

    const refetch = () => {
      if (cancelled) return;
      fetchInstallRun(runId)
        .then((r) => {
          if (cancelled) return;
          latestStatus = r.status;
          setRun(r);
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
          const snap = JSON.parse(data) as InstallRun;
          latestStatus = snap.status;
          setRun(snap);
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

    const scheduleReconnect = () => {
      if (cancelled) return;
      // Run is already done — no need to reconnect.
      if (latestStatus && TERMINAL_STATUSES.has(latestStatus)) return;
      if (reconnectAttempt >= RECONNECT_BACKOFFS_MS.length) {
        startPolling();
        return;
      }
      const delay = RECONNECT_BACKOFFS_MS[reconnectAttempt];
      reconnectAttempt++;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectStream();
      }, delay);
    };

    const connectStream = async () => {
      if (cancelled) return;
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

        const result = await readSSE(
          res,
          (eventName, data) => {
            if (cancelled) return;
            handleEvent(eventName, data);
          },
          { signal: ctrl.signal },
        );

        if (cancelled || result === "aborted") return;

        // Clean close from the server. Reset the failure counter (we got a
        // healthy connection) and try to reconnect — covers the case where
        // the server restarted mid-install.
        sseFailures = 0;
        scheduleReconnect();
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
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [runId]);

  return { run, error, bytesDone: bytes.done, bytesTotal: bytes.total };
}
