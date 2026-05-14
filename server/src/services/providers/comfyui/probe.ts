import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

// ComfyUI startup is slow (model loading, CUDA init); give the probe more
// headroom than the other providers.
const PROBE_TIMEOUT_MS = 5000;

interface SystemStatsResp {
  system?: unknown;
  devices?: unknown[];
}

/**
 * ComfyUI's `/system_stats` returns JSON `{system: {os, ...}, devices: [...]}`
 * when up. We treat the presence of either field as "up" — some builds omit
 * `devices` when no GPU is attached, and `system` is technically optional in
 * unusual builds. Any ProviderRequestError (non-2xx) or fetch failure
 * collapses to `null`; the probe is binary.
 */
export async function probeComfyUI(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    const resp = await providerFetch<SystemStatsResp>(
      handle,
      "/system_stats",
      { method: "GET", signal },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    if (!resp.system && !resp.devices) return null;
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
