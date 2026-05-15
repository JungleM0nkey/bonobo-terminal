import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CAPABILITIES } from "../capabilities/registry.js";
import { listProviders } from "../providers/index.js";

export interface Recommendation {
  repoId: string;
  quantHint?: string;
  sizeBytes?: number;
  rationale: string;
}

export interface RecommendedModelsFile {
  entries: Record<string, Recommendation | null>;
}

const DATA_PATH = resolve(import.meta.dir, "../../../data/recommended-models.json");

let cache: RecommendedModelsFile | null = null;

export function loadRecommendedModels(): Record<string, Recommendation | null> {
  if (cache === null) {
    const raw = readFileSync(DATA_PATH, "utf-8");
    cache = JSON.parse(raw) as RecommendedModelsFile;
  }
  return cache.entries;
}

/** Key format: "<capabilityId>.<providerId>". */
export function lookupRecommendation(key: string): Recommendation | null {
  const entries = loadRecommendedModels();
  const value = entries[key];
  return value ?? null;
}

/** Boot-time assertion: every key references a known capability and provider. */
export function assertNoRecommendedModelDrift(): void {
  const entries = loadRecommendedModels();
  const capIds = new Set(CAPABILITIES.map((c) => c.id as string));
  const providerIds = new Set(listProviders().map((p) => p.id));

  for (const key of Object.keys(entries)) {
    const lastDot = key.lastIndexOf(".");
    if (lastDot === -1) {
      throw new Error(
        `recommended-models drift: key "${key}" must be "<capability>.<provider>"`,
      );
    }
    const capId = key.slice(0, lastDot);
    const providerId = key.slice(lastDot + 1);
    if (!capIds.has(capId)) {
      throw new Error(
        `recommended-models drift: unknown capability "${capId}" in key "${key}"`,
      );
    }
    if (!providerIds.has(providerId)) {
      throw new Error(
        `recommended-models drift: unknown provider "${providerId}" in key "${key}"`,
      );
    }
  }
}

/** Test-only cache reset. */
export function _resetCacheForTesting(): void {
  cache = null;
}
