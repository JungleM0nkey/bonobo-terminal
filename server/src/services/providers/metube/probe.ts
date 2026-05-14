import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

/**
 * MeTube exposes `GET /history` (returns `{queue, done}`) on every healthy
 * instance — there's no dedicated `/health` endpoint. We treat any 2xx
 * response as ok. ProviderRequestError (non-2xx) and any other fetch
 * failure collapse to `null` — the probe is binary: ok or not.
 */
export async function probeMeTube(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    await providerFetch(
      handle,
      "/history",
      { method: "GET", signal },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
