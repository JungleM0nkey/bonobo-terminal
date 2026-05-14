import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ProbeResult, ServiceHandle } from "../types.js";

const PROBE_TIMEOUT_MS = 3000;

interface TagsResponse {
  models?: Array<{ name: string; size?: number }>;
}

export async function probeOllama(
  handle: ServiceHandle,
  signal: AbortSignal,
): Promise<ProbeResult | null> {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    const data = await providerFetch<TagsResponse>(
      handle,
      "/api/tags",
      { method: "GET", signal },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    const latencyMs = Math.round(performance.now() - start);
    const models = (data.models ?? []).map((m) => ({
      name: m.name,
      size: m.size ?? 0,
    }));
    return { ok: true, latencyMs, discovered: { models } };
  } catch (err) {
    if (err instanceof ProviderRequestError) return null;
    return null;
  }
}
