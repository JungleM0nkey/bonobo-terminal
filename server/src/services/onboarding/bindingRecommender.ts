import { CAPABILITIES } from "../capabilities/registry.js";
import { getProvider } from "../providers/registry.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";
import type { Host } from "../hosts/types.js";
import type { BindingRecord } from "../capabilities/types.js";
import { lookupRecommendation } from "./recommendedModels.js";

export interface CurrentBindingInfo {
  capability: string;
  binding: BindingRecord;
  hostLabel: string;
}

export async function recommendBindingsForHost(
  host: Host,
  currentBindings: CurrentBindingInfo[],
): Promise<BindingSuggestion[]> {
  const bindingByCap = new Map(
    currentBindings.map((cb) => [cb.capability, cb] as const),
  );

  const out: BindingSuggestion[] = [];

  for (const service of host.services) {
    if (!service.enabled) continue;
    const provider = getProvider(service.providerId);
    if (!provider) continue;
    const offered = new Set<string>(provider.offers);

    for (const cap of CAPABILITIES) {
      const missing = cap.requires.filter((r) => !offered.has(r));
      if (missing.length > 0) continue;

      const existing = bindingByCap.get(cap.id as string);
      const rec = lookupRecommendation(`${cap.id}.${provider.id}`);

      out.push({
        capability: cap.id as string,
        hostId: host.id,
        providerId: provider.id,
        port: service.port,
        ...(rec?.repoId ? { modelHint: rec.repoId } : {}),
        ...(existing
          ? {
              currentBinding: {
                hostId: existing.binding.hostId,
                providerId: existing.binding.providerId,
                label: existing.hostLabel,
              },
            }
          : {}),
      });
    }
  }

  // Unbound (no currentBinding) sort before bound (with currentBinding).
  out.sort((a, b) => {
    const aBound = a.currentBinding ? 1 : 0;
    const bBound = b.currentBinding ? 1 : 0;
    return aBound - bBound;
  });

  return out;
}
