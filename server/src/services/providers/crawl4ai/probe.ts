import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

interface HealthResp {
  status?: string;
}

/**
 * Crawl4AI's `/health` returns JSON like `{"status":"ok"}` when the server
 * is ready to accept requests. We route through providerFetch (which parses
 * JSON + drains the body). ProviderRequestError (non-2xx) and any other
 * fetch failure collapse to `null` — the probe is binary: ok or not.
 *
 * Some Crawl4AI builds also expose `{"status":"healthy"}`; we accept any
 * truthy string under `status` so the probe survives minor server-side
 * shape drift.
 */
export async function probeCrawl4ai(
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
    if (!resp || typeof resp.status !== "string" || resp.status.length === 0) {
      return null;
    }
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
