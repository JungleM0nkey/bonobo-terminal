import { probeHost } from "./hostProbeService.js";
import type { HostStore } from "./hostStore.js";

const DEFAULT_INTERVAL_MS = 30_000;

export interface HostHealthTransition {
  hostId: string;
  providerId: string;
  ok: boolean;
}

export interface HostHealthMonitorOptions {
  intervalMs?: number;
  onTransition?: (transition: HostHealthTransition) => void;
  now?: () => string;
}

export interface HostHealthMonitor {
  start(): void;
  stop(): void;
  cycleOnce(): Promise<void>;
}

export function createHostHealthMonitor(
  hosts: HostStore,
  opts: HostHealthMonitorOptions = {},
): HostHealthMonitor {
  const interval = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  const now = opts.now ?? (() => new Date().toISOString());
  let timer: ReturnType<typeof setInterval> | null = null;

  async function cycleOnce(): Promise<void> {
    for (const host of hosts.list()) {
      if (host.services.every((s) => !s.enabled)) continue;
      const results = await probeHost(host, new AbortController().signal);
      let dirty = false;
      const updated = { ...host, services: host.services.map((service) => {
        const r = results.find((x) => x.providerId === service.providerId && x.port === service.port);
        if (!r) return service;
        const prevOk = service.lastProbe?.ok;
        const newOk = !!r.result?.ok;
        const lastProbe = {
          at: now(),
          ok: newOk,
          latencyMs: r.latencyMs,
          ...(r.result?.discovered ? { discovered: r.result.discovered } : {}),
        };
        // Emit only on transitions (or when there was no previous probe and we have a new state)
        if (prevOk !== newOk) {
          opts.onTransition?.({ hostId: host.id, providerId: service.providerId, ok: newOk });
          dirty = true;
        }
        return { ...service, lastProbe };
      })};
      // Always upsert if anything changed, but only persist transitions to disk
      // (cycleOnce doesn't gate persistence — the upsert persists every cycle's
      // updated lastProbe.at. For Phase D we accept the write amplification;
      // Phase E can optimize.)
      if (dirty || updated.services.some((s, i) => s.lastProbe !== host.services[i]?.lastProbe)) {
        hosts.upsert(updated);
      }
    }
  }

  return {
    start() {
      if (timer !== null) return;
      timer = setInterval(() => { void cycleOnce(); }, interval);
    },
    stop() {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    },
    cycleOnce,
  };
}
