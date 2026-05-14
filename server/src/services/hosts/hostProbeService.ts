import { getProvider } from "../providers/registry.js";
import type { Host } from "./types.js";
import type { ProbeResult } from "../providers/types.js";

const TOTAL_DEADLINE_MS = 5000;
const PER_PROBE_DEADLINE_MS = 3000;

export interface ServiceProbeResult {
  providerId: string;
  port: number;
  result: ProbeResult | null;
  error?: string;
  latencyMs: number;
}

function buildHandle(host: Host, service: Host["services"][number]) {
  const baseUrl = `http://${host.hostname}:${service.port}`;
  return {
    hostId: host.id,
    hostname: host.hostname,
    port: service.port,
    auth: service.auth,
    baseUrl,
    getHeaders: () => ({}), // probes don't need auth headers
  };
}

export async function probeHost(
  host: Host,
  signal: AbortSignal,
): Promise<ServiceProbeResult[]> {
  // Total deadline guard
  const totalController = new AbortController();
  const totalTimer = setTimeout(() => totalController.abort(), TOTAL_DEADLINE_MS);
  const combinedSignal = AbortSignal.any([signal, totalController.signal]);

  const promises = host.services.map(async (service): Promise<ServiceProbeResult> => {
    const start = performance.now();
    const provider = getProvider(service.providerId);
    if (!provider) {
      return {
        providerId: service.providerId,
        port: service.port,
        result: null,
        error: `provider "${service.providerId}" is not registered`,
        latencyMs: 0,
      };
    }
    // Per-probe deadline
    const perController = new AbortController();
    const perTimer = setTimeout(() => perController.abort(), PER_PROBE_DEADLINE_MS);
    const probeSignal = AbortSignal.any([combinedSignal, perController.signal]);
    // Short-circuit if already aborted (caller or total deadline). This
    // covers providers whose probe implementations don't thread the signal
    // through to fetch().
    if (probeSignal.aborted) {
      clearTimeout(perTimer);
      return {
        providerId: service.providerId,
        port: service.port,
        result: null,
        error: "aborted",
        latencyMs: Math.round(performance.now() - start),
      };
    }
    try {
      const handle = buildHandle(host, service);
      const result = await provider.probe(handle, probeSignal);
      return {
        providerId: service.providerId,
        port: service.port,
        result,
        latencyMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      return {
        providerId: service.providerId,
        port: service.port,
        result: null,
        error: (err as Error).message,
        latencyMs: Math.round(performance.now() - start),
      };
    } finally {
      clearTimeout(perTimer);
    }
  });

  const results = await Promise.allSettled(promises);
  clearTimeout(totalTimer);

  return results.map((r, i) =>
    r.status === "fulfilled" ? r.value : {
      providerId: host.services[i]!.providerId,
      port: host.services[i]!.port,
      result: null,
      error: (r.reason as Error).message,
      latencyMs: 0,
    },
  );
}
