import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../services/api.js";

export interface HostNetworkInterface {
  name: string;
  ipv4: string | null;
  cidr: string | null;
  state: "UP" | "DOWN";
}

export interface HostNetworkPayload {
  hostname: string;
  interfaces: HostNetworkInterface[];
  gateway: { ip: string; iface: string } | null;
  dns: string[];
}

const POLL_INTERVAL_MS = 60_000;

/**
 * Fetch + auto-refresh host network info from `GET /api/system/host-network`.
 * Polls every 60s while the Network tab is mounted; the backend caches the
 * underlying `ip` reads for 5s so this stays cheap. `manualRefresh()` powers
 * the section's refresh-icon button.
 */
export function useHostNetwork(): {
  data: HostNetworkPayload | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
} {
  const [data, setData] = useState<HostNetworkPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchOnce = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const res = await apiFetch("/api/system/host-network", { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as HostNetworkPayload;
      if (signal?.aborted) return;
      setData(json);
      setError(null);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load host network");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchOnce(controller.signal).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    const id = setInterval(() => {
      void fetchOnce(controller.signal);
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(id);
      controller.abort();
    };
  }, [fetchOnce]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchOnce();
    } finally {
      setRefreshing(false);
    }
  }, [fetchOnce]);

  return { data, loading, error, refreshing, refresh };
}
