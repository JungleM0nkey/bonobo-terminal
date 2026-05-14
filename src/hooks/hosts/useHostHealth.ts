/**
 * Subscribes to `/api/system/host-health` SSE and exposes the latest
 * service-level health per host as a keyed map. Drives the live status
 * pulses on `<HostCard>` and the `<CapabilityRow>` traffic-light dots.
 *
 * EventSource isn't viable here because the backend's auth middleware
 * requires `Authorization: Bearer <token>` — EventSource doesn't support
 * custom headers. Mirrors the fetch + readSSE pattern from
 * `useKnowledgeMapStream.ts`, with reconnect-with-backoff so transient
 * blips don't drop the panel into a permanently empty state.
 */
import { useEffect, useState } from "react";
import { getAuthToken } from "../../services/api.js";
import { readSSE } from "../../services/sse/readSSE.js";
import type { Host, HostHealthTransition } from "../../types/capabilities.js";

const ENDPOINT = "/api/system/host-health";
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export interface ServiceHealth {
  providerId: string;
  ok: boolean;
  at: string;
}

export type HostHealthMap = Record<string, ServiceHealth[]>;

export function useHostHealth(): HostHealthMap {
  const [health, setHealth] = useState<HostHealthMap>({});

  useEffect(() => {
    let cancelled = false;
    const controllers = new Set<AbortController>();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = RECONNECT_BASE_MS;

    function applySnapshot(hosts: Host[]) {
      const initial: HostHealthMap = {};
      for (const h of hosts) {
        initial[h.id] = h.services.map((s) => ({
          providerId: s.providerId,
          ok: s.lastProbe?.ok ?? false,
          at: s.lastProbe?.at ?? new Date(0).toISOString(),
        }));
      }
      if (!cancelled) setHealth(initial);
    }

    function applyTransition(t: HostHealthTransition) {
      if (cancelled) return;
      setHealth((prev) => {
        const services = prev[t.hostId] ?? [];
        const idx = services.findIndex((s) => s.providerId === t.providerId);
        const at = new Date().toISOString();
        const updated =
          idx >= 0
            ? services.map((s, i) =>
                i === idx ? { ...s, ok: t.ok, at } : s,
              )
            : [...services, { providerId: t.providerId, ok: t.ok, at }];
        return { ...prev, [t.hostId]: updated };
      });
    }

    async function connect() {
      if (cancelled) return;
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
        backoffMs = RECONNECT_BASE_MS;

        await readSSE(
          res,
          (eventName, data) => {
            if (cancelled) return;
            if (eventName === "heartbeat") return;
            try {
              const parsed = JSON.parse(data);
              if (eventName === "snapshot" && Array.isArray(parsed?.hosts)) {
                applySnapshot(parsed.hosts as Host[]);
              } else if (eventName === "host-health") {
                applyTransition(parsed as HostHealthTransition);
              }
            } catch (e) {
              console.debug("[useHostHealth] malformed SSE JSON:", e);
            }
          },
          { signal: ctrl.signal },
        );
      } catch (err) {
        if (cancelled) return;
        if ((err as { name?: string }).name === "AbortError") return;
        // Fall through to reconnect.
      } finally {
        controllers.delete(ctrl);
      }

      if (cancelled) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, backoffMs);
      backoffMs = Math.min(backoffMs * 2, RECONNECT_MAX_MS);
    }

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      for (const ctrl of controllers) ctrl.abort();
      controllers.clear();
    };
  }, []);

  return health;
}
