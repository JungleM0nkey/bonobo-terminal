/**
 * Fetches `/api/capabilities/registry` once per app lifetime and caches the
 * result in module-level state. Consumers (BindStep, CapabilityRow,
 * DiscoverStep, HostCard) read the same snapshot — no per-mount refetch.
 *
 * The registry is static metadata (icon + description + label), so the cache
 * never needs invalidation; a hard refresh re-fetches it on the next mount.
 */
import { useEffect, useState } from "react";
import { fetchJson } from "../../services/api.js";
import {
  capabilityIcon,
  providerIcon,
  DefaultCapabilityIcon,
  type IconComponent,
} from "../../components/onboarding/capabilityIcons.js";
import type {
  CapabilityRegistry,
  CapabilityRegistryEntry,
  ProviderRegistryEntry,
} from "../../types/capabilities.js";

let cache: CapabilityRegistry | null = null;
let pending: Promise<CapabilityRegistry> | null = null;

async function load(): Promise<CapabilityRegistry> {
  if (cache) return cache;
  if (pending) return pending;
  pending = fetchJson<CapabilityRegistry>("/api/capabilities/registry")
    .then((data) => {
      cache = data ?? { capabilities: [], providers: [] };
      pending = null;
      return cache;
    })
    .catch((err) => {
      // On failure, freeze an empty registry into the cache so remounts
      // fall back to raw ids + default icons rather than retry-storming
      // every render. The next page refresh will re-fetch.
      cache = { capabilities: [], providers: [] };
      pending = null;
      throw err;
    });
  return pending;
}

export interface CapabilityMeta {
  label: string;
  description: string;
  icon: IconComponent;
}

export interface ProviderMeta {
  label: string;
  icon: IconComponent;
  description: string;
}

export interface UseCapabilityRegistryReturn {
  registry: CapabilityRegistry | null;
  loading: boolean;
  /** Resolve a capability id to its display metadata. Falls back to the raw
   *  id and a generic icon when the registry hasn't loaded or the id is
   *  unknown (e.g. a stale binding for a removed capability). */
  capabilityMeta: (id: string) => CapabilityMeta;
  /** Resolve a provider id to its display metadata. */
  providerMeta: (id: string) => ProviderMeta;
}

function resolveCapabilityMeta(
  registry: CapabilityRegistry | null,
  id: string,
): CapabilityMeta {
  const entry: CapabilityRegistryEntry | undefined = registry?.capabilities.find(
    (c) => c.id === id,
  );
  if (!entry) {
    return { label: id, description: "", icon: DefaultCapabilityIcon };
  }
  return {
    label: entry.label,
    description: entry.description,
    icon: capabilityIcon(entry.iconKey),
  };
}

function resolveProviderMeta(
  registry: CapabilityRegistry | null,
  id: string,
): ProviderMeta {
  const entry: ProviderRegistryEntry | undefined = registry?.providers.find(
    (p) => p.id === id,
  );
  return {
    label: entry?.label ?? id,
    icon: providerIcon(entry?.iconKey),
    description: entry?.description ?? "",
  };
}

export function useCapabilityRegistry(): UseCapabilityRegistryReturn {
  const [registry, setRegistry] = useState<CapabilityRegistry | null>(cache);
  const [loading, setLoading] = useState(cache === null);

  useEffect(() => {
    if (cache) {
      setRegistry(cache);
      setLoading(false);
      return;
    }
    let cancelled = false;
    void load()
      .then((data) => {
        if (!cancelled) {
          setRegistry(data);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    registry,
    loading,
    capabilityMeta: (id) => resolveCapabilityMeta(registry, id),
    providerMeta: (id) => resolveProviderMeta(registry, id),
  };
}

/** Test-only: reset the module cache between suites. */
export function _resetCapabilityRegistryCache(): void {
  cache = null;
  pending = null;
}
