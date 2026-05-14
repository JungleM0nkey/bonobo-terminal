import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

/**
 * Qdrant /healthz returns a plaintext "ok" body (not JSON), so we cannot
 * reuse providerFetch (which assumes a JSON response). Probe with raw
 * fetch + an AbortController-backed timeout.
 */
export async function probeQdrant(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const combined = AbortSignal.any([controller.signal, signal]);
  try {
    const res = await fetch(`${handle.baseUrl}/healthz`, {
      method: "GET",
      headers: handle.getHeaders(),
      signal: combined,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    // Drain body so the connection can be reused.
    await res.text().catch(() => "");
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch {
    clearTimeout(timer);
    return null;
  }
}
