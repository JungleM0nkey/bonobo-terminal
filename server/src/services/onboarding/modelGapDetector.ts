import type { ModelGap } from "@bonobo/shared-schemas";
import type { BindingDescription } from "../capabilities/types.js";
import type { Host } from "../hosts/types.js";
import { lookupRecommendation } from "./recommendedModels.js";

/** Injected so tests can avoid real fetches. */
export interface GapDetectorDeps {
  listOllamaTags: (baseUrl: string) => Promise<string[]>;
  hasLocalPreset: (capability: string) => boolean;
}

interface DetectOptions {
  hostId?: string;
}

const EMBEDDING_FAMILIES = [
  /embed/i,
  /minilm/i,
  /bge/i,
  /e5/i,
];

const VECTOR_PROVIDERS = new Set(["qdrant", "meilisearch"]);

export async function detectModelGaps(
  hosts: Host[],
  bindings: BindingDescription[],
  deps: GapDetectorDeps,
  opts: DetectOptions = {},
): Promise<ModelGap[]> {
  const hostById = new Map(hosts.map((h) => [h.id, h]));
  const out: ModelGap[] = [];

  for (const b of bindings) {
    if (!b.bound || !b.hostId || !b.providerId) continue;
    if (opts.hostId && b.hostId !== opts.hostId) continue;
    const host = hostById.get(b.hostId);
    if (!host) continue;

    // Providers with no model concept → always ok.
    if (VECTOR_PROVIDERS.has(b.providerId)) {
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "ok",
      });
      continue;
    }

    if (b.providerId === "ollama") {
      const service = host.services.find((s) => s.providerId === "ollama");
      if (!service) continue;
      const baseUrl = `http://${host.hostname}:${service.port}`;
      try {
        const tags = await deps.listOllamaTags(baseUrl);
        const needsEmbedding = b.capability === "embed";
        const hasMatch = needsEmbedding
          ? tags.some((t) => EMBEDDING_FAMILIES.some((re) => re.test(t)))
          : tags.length > 0;
        if (hasMatch) {
          out.push({
            capability: b.capability,
            hostId: b.hostId,
            providerId: b.providerId,
            status: "ok",
          });
        } else {
          const rec = lookupRecommendation(`${b.capability}.ollama`);
          out.push({
            capability: b.capability,
            hostId: b.hostId,
            providerId: b.providerId,
            status: "missing-model",
            ...(rec ? { recommended: rec } : {}),
          });
        }
      } catch {
        out.push({
          capability: b.capability,
          hostId: b.hostId,
          providerId: b.providerId,
          status: "model-unreachable",
        });
      }
      continue;
    }

    // openai-compat / llama-server: presence of a preset wired to this capability
    if (deps.hasLocalPreset(b.capability)) {
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "ok",
      });
    } else {
      const rec = lookupRecommendation(`${b.capability}.${b.providerId}`);
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "missing-model",
        ...(rec ? { recommended: rec } : {}),
      });
    }
  }

  return out;
}

/** Default Ollama tags fetcher. Production callers inject this. */
export async function defaultListOllamaTags(baseUrl: string): Promise<string[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return (data.models ?? []).map((m) => m.name);
  } finally {
    clearTimeout(t);
  }
}
