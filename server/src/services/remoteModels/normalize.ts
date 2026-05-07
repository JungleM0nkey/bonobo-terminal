/**
 * Capability merging — three-source priority:
 *
 *   1. provider        (came from the strategy's `inferCapabilities`)
 *   2. static-override (committed JSON map for fields the provider doesn't expose)
 *   3. fallback        (heuristic by model-name pattern)
 *
 * The catalog façade calls `mergeCapabilities` for every entry returned
 * from a strategy. The resulting `RemoteModel` carries a single
 * `capabilitySource` value indicating the *highest-priority* source that
 * contributed any field — a coarse signal good enough for the UI's "?"
 * tooltip, since per-field provenance would balloon the wire shape.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import type {
  ProviderId,
  RemoteModelCapabilities,
  CapabilitySource,
} from "@bonobo/shared-schemas";

const OVERRIDES_PATH = join(
  SERVER_DATA_DIR,
  "remote-capability-overrides.json",
);

/**
 * Cached overrides JSON. Re-read on `__reloadOverridesForTests` since the
 * file is committed and rarely changes at runtime.
 */
let overridesCache: Record<
  ProviderId,
  Record<string, Partial<RemoteModelCapabilities>>
> | null = null;

function loadOverrides(): Record<
  ProviderId,
  Record<string, Partial<RemoteModelCapabilities>>
> {
  if (overridesCache !== null) return overridesCache;
  try {
    const raw = readFileSync(OVERRIDES_PATH, "utf-8");
    overridesCache = JSON.parse(raw) as Record<
      ProviderId,
      Record<string, Partial<RemoteModelCapabilities>>
    >;
  } catch {
    overridesCache = {} as Record<
      ProviderId,
      Record<string, Partial<RemoteModelCapabilities>>
    >;
  }
  return overridesCache;
}

export function __reloadOverridesForTests(): void {
  overridesCache = null;
}

const VISION_PATTERN = /\b(vl|vision|multimodal|gemini-?pro-?vision)\b/i;

function fallbackVision(modelId: string): boolean {
  return VISION_PATTERN.test(modelId);
}

const DEFAULT_CAPABILITIES: RemoteModelCapabilities = {
  contextLength: null,
  maxOutputTokens: null,
  supportsVision: false,
  supportsTools: true,
  supportsThinking: false,
  pricing: null,
  tier: null,
};

/**
 * Merge capabilities from the three sources. Returns both the merged
 * capabilities and the highest-priority source that contributed.
 */
export function mergeCapabilities(
  providerId: ProviderId,
  modelId: string,
  fromProvider: Partial<RemoteModelCapabilities>,
): { capabilities: RemoteModelCapabilities; source: CapabilitySource } {
  const overrides = loadOverrides()[providerId]?.[modelId] ?? {};
  const fallback: Partial<RemoteModelCapabilities> = {
    supportsVision: fallbackVision(modelId),
  };

  // Priority: provider > override > fallback > defaults
  const merged: RemoteModelCapabilities = {
    contextLength:
      fromProvider.contextLength ??
      overrides.contextLength ??
      fallback.contextLength ??
      DEFAULT_CAPABILITIES.contextLength,
    maxOutputTokens:
      fromProvider.maxOutputTokens ??
      overrides.maxOutputTokens ??
      fallback.maxOutputTokens ??
      DEFAULT_CAPABILITIES.maxOutputTokens,
    supportsVision:
      fromProvider.supportsVision ??
      overrides.supportsVision ??
      fallback.supportsVision ??
      DEFAULT_CAPABILITIES.supportsVision,
    supportsTools:
      fromProvider.supportsTools ??
      overrides.supportsTools ??
      DEFAULT_CAPABILITIES.supportsTools,
    supportsThinking:
      fromProvider.supportsThinking ??
      overrides.supportsThinking ??
      DEFAULT_CAPABILITIES.supportsThinking,
    pricing:
      fromProvider.pricing ?? overrides.pricing ?? DEFAULT_CAPABILITIES.pricing,
    tier: fromProvider.tier ?? overrides.tier ?? DEFAULT_CAPABILITIES.tier,
  };

  // Determine the highest-priority source that contributed *anything*.
  const providerContributed = Object.values(fromProvider).some(
    (v) => v !== undefined && v !== null,
  );
  if (providerContributed) {
    return { capabilities: merged, source: "provider" };
  }
  const overrideContributed = Object.keys(overrides).length > 0;
  if (overrideContributed) {
    return { capabilities: merged, source: "static-override" };
  }
  return { capabilities: merged, source: "fallback" };
}
