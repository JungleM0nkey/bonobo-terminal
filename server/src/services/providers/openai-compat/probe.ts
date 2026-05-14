import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

interface ModelsResponse {
  data?: Array<{ id: string }>;
}

export async function probeOpenAICompat(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    const data = await providerFetch<ModelsResponse>(
      handle,
      "/v1/models",
      { method: "GET", signal },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: true,
      latencyMs,
      discovered: { models: (data.data ?? []).map((m) => m.id) },
    };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
