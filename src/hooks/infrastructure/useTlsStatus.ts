import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../services/api.js";

/** Mirrors `TlsStatus` from `server/src/services/tls/selfSignedCert.ts`. */
export interface TlsSanList {
  dns: string[];
  ip: string[];
}

export interface TlsStatusPayload {
  provisioned: boolean;
  fingerprint: string | null;
  notBefore: string | null;
  notAfter: string | null;
  daysRemaining: number | null;
  sans: TlsSanList | null;
  liveSans: TlsSanList;
  sansDrift: boolean;
  certPath: string;
  keyPath: string;
  serverHttps: boolean;
}

/** Fetch + cache the TLS cert status from `GET /api/system/tls`, and expose
 *  a `provision({ rotate })` action that POSTs to the provisioning route
 *  and slots the returned status back into local state. Polls every 60s
 *  (cheap pure-fs probe) so expiry/SAN-drift surfaces without a manual
 *  refresh while the user has the panel open. */
const POLL_INTERVAL_MS = 60_000;

export function useTlsStatus(): {
  data: TlsStatusPayload | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  /** True while a provision/rotate POST is in flight. */
  busy: boolean;
  refresh: () => Promise<void>;
  provision: (opts?: { rotate?: boolean }) => Promise<void>;
} {
  const [data, setData] = useState<TlsStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchOnce = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const res = await apiFetch("/api/system/tls", { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as TlsStatusPayload;
      if (signal?.aborted) return;
      setData(json);
      setError(null);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load TLS status");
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

  const provision = useCallback(async (opts?: { rotate?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/system/tls/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rotate: opts?.rotate === true }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const json = (await res.json()) as TlsStatusPayload;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to provision TLS cert");
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  return { data, loading, error, refreshing, busy, refresh, provision };
}
