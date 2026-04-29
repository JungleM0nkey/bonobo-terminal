/**
 * Subscribes to /api/install-runs/:id/sse and returns the latest InstallRun
 * snapshot. Falls back to polling if SSE drops repeatedly.
 */

import { useEffect, useState } from "react";
import {
  fetchInstallRun,
  installRunSseUrl,
  type InstallRun,
} from "../services/installRunsApi.js";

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
    let stopped = false;
    let es: EventSource | null = null;
    let pollHandle: ReturnType<typeof setInterval> | null = null;
    let sseFailures = 0;

    const startPolling = () => {
      if (pollHandle) return;
      pollHandle = setInterval(() => {
        fetchInstallRun(runId)
          .then((r) => {
            if (!stopped) setRun(r);
          })
          .catch((e) => setError(e as Error));
      }, 2000);
    };

    const startSse = () => {
      es = new EventSource(installRunSseUrl(runId));
      es.addEventListener("snapshot", (e) => {
        try {
          setRun(JSON.parse((e as MessageEvent).data) as InstallRun);
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("phase", () => {
        if (!stopped) {
          fetchInstallRun(runId)
            .then(setRun)
            .catch(() => {});
        }
      });
      es.addEventListener("progress", (e) => {
        try {
          const ev = JSON.parse((e as MessageEvent).data) as {
            bytesDone: number;
            bytesTotal: number;
          };
          setBytes({ done: ev.bytesDone, total: ev.bytesTotal });
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("done", () => {
        if (!stopped) {
          fetchInstallRun(runId)
            .then(setRun)
            .catch(() => {});
        }
      });
      es.onerror = () => {
        sseFailures++;
        if (sseFailures >= 3) {
          es?.close();
          startPolling();
        }
      };
    };

    fetchInstallRun(runId)
      .then(setRun)
      .catch((e) => setError(e as Error));
    startSse();

    return () => {
      stopped = true;
      es?.close();
      if (pollHandle) clearInterval(pollHandle);
    };
  }, [runId]);

  return { run, error, bytesDone: bytes.done, bytesTotal: bytes.total };
}
