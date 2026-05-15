import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { ServiceProbeResult } from "../../types/capabilities.js";

export function useProbeAll(): {
  probe: (hostname: string) => Promise<ServiceProbeResult[]>;
  running: boolean;
} {
  const [running, setRunning] = useState(false);
  const probe = useCallback(async (hostname: string) => {
    setRunning(true);
    try {
      const res = await apiFetch("/api/hosts/probe-all", {
        method: "POST",
        body: JSON.stringify({ hostname }),
      });
      if (!res.ok) throw new Error(`probe-all failed: ${res.status}`);
      const data = (await res.json()) as { results: ServiceProbeResult[] };
      return data.results;
    } finally {
      setRunning(false);
    }
  }, []);
  return { probe, running };
}
