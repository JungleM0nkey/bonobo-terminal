/**
 * Drives the AddHostWizard's Step 2 (probe-and-pick): constructs a
 * minimal `Host` draft (with `id: "draft"` so the backend doesn't
 * persist) and forwards the result list verbatim from
 * `POST /api/hosts/probe`. Backend route in `server/src/routes/system/hosts.ts`.
 */
import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type {
  Host,
  HostService,
  ServiceProbeResult,
} from "../../types/capabilities.js";

export interface ProbeDraft {
  label: string;
  hostname: string;
  services?: HostService[];
}

export interface UseProbeReturn {
  probe: (draft: ProbeDraft) => Promise<ServiceProbeResult[]>;
  running: boolean;
}

export function useProbe(): UseProbeReturn {
  const [running, setRunning] = useState(false);

  const probe = useCallback(
    async (draft: ProbeDraft): Promise<ServiceProbeResult[]> => {
      setRunning(true);
      try {
        const host: Host = {
          id: "draft",
          label: draft.label,
          hostname: draft.hostname,
          createdAt: new Date().toISOString(),
          services: draft.services ?? [],
        };
        const res = await apiFetch("/api/hosts/probe", {
          method: "POST",
          body: JSON.stringify({ host }),
        });
        if (!res.ok) {
          throw new Error(`Probe failed: ${res.status}`);
        }
        const data = (await res.json()) as { results: ServiceProbeResult[] };
        return data.results;
      } finally {
        setRunning(false);
      }
    },
    [],
  );

  return { probe, running };
}
