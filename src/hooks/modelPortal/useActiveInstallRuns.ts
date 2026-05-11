/**
 * Polls /api/install-runs every 5s to surface active install runs in the UI.
 * Per-run details (phase, progress) come from useInstallRun's SSE stream;
 * this hook only answers "which runs are active right now".
 */

import { useEffect, useState } from "react";
import { listInstallRuns, type InstallRun } from "../../services/installRunsApi.js";

const POLL_INTERVAL_MS = 5_000;

export function useActiveInstallRuns(): { active: InstallRun[]; error: Error | null } {
  const [active, setActive] = useState<InstallRun[]>([]);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      listInstallRuns()
        .then((res) => {
          if (!cancelled) setActive(res.active);
        })
        .catch((e) => {
          if (!cancelled) setError(e as Error);
        });
    };
    tick();
    const handle = setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(handle);
    };
  }, []);

  return { active, error };
}
