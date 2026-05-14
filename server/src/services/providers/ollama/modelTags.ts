import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";
import type { ResourceDescriptor, ServiceHandle } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

const PROBE_TIMEOUT_MS = 3000;

export type OllamaModelKind = "chat" | "vision" | "embed";

interface ShowResponse {
  capabilities?: string[];
  details?: { family?: string };
}

interface TagsResponse {
  models?: Array<{ name: string; size?: number }>;
}

export async function detectModelKind(
  handle: ServiceHandle,
  model: string,
): Promise<OllamaModelKind | null> {
  try {
    const data = await providerFetch<ShowResponse>(
      handle,
      "/api/show",
      { method: "POST", body: JSON.stringify({ name: model }) },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    const caps = (data.capabilities ?? []).map((c) => c.toLowerCase());
    if (caps.some((c) => c.includes("embed"))) return "embed";
    if (caps.some((c) => c.includes("vision"))) return "vision";
    return "chat";
  } catch (err) {
    if (err instanceof ProviderRequestError && err.status === 404) return null;
    return null;
  }
}

const KIND_PER_CAPABILITY: Partial<Record<CapabilityId, OllamaModelKind>> = {
  vision: "vision",
  embed: "embed",
  summarize: "chat",
  "summarize.fast": "chat",
  research: "chat",
};

export async function listOllamaResources(
  handle: ServiceHandle,
  capability: CapabilityId,
): Promise<ResourceDescriptor[]> {
  const wantKind = KIND_PER_CAPABILITY[capability];
  if (!wantKind) return [];

  let tags: TagsResponse;
  try {
    tags = await providerFetch<TagsResponse>(
      handle,
      "/api/tags",
      { method: "GET" },
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
  } catch {
    return [];
  }

  const models = tags.models ?? [];
  const results: ResourceDescriptor[] = [];
  const kinds = await Promise.all(
    models.map((m) => detectModelKind(handle, m.name)),
  );
  for (let i = 0; i < models.length; i++) {
    if (kinds[i] === wantKind) {
      const m = models[i]!;
      results.push({ id: m.name, label: m.name, sizeBytes: m.size });
    }
  }
  return results;
}
