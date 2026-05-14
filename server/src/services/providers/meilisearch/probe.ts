import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

interface HealthResp {
  status?: string;
}

/**
 * Meilisearch's `/health` returns JSON `{"status": "available"}` when the
 * server is ready to accept requests. Unlike Qdrant's plaintext `/healthz`,
 * we can route through providerFetch (which already parses JSON + drains
 * the body). ProviderRequestError (non-2xx) and any other fetch failure
 * collapse to `null` — the probe is binary: ok or not.
 */
export async function probeMeilisearch(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    const resp = await providerFetch<HealthResp>(
      handle,
      "/health",
      { method: "GET", signal },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    if (resp?.status !== "available") return null;
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
