import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api";
import { useUIStore } from "../../stores/uiStore.js";

/** Shared llama start/stop/restart handler used by StatusBar and ModelPanel. */
export function useLlamaActions() {
  const setLlamaStatus = useUIStore((s) => s.setLlamaStatus);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const handleAction = useCallback(async (action: "start" | "stop" | "restart") => {
    setActionLoading(action);
    try {
      const res = await apiFetch(`/api/llama/${action}`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        if (data.status) {
          setLlamaStatus(data.status, data.error ?? null);
        }
      }
    } catch {
      /* status updates via SSE */
    } finally {
      setActionLoading(null);
    }
  }, [setLlamaStatus]);

  return { handleAction, actionLoading };
}
