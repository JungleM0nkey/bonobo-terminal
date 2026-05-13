/**
 * ProviderCatalogStrategy — the per-provider seam.
 *
 * Concrete implementations:
 *   - openaiCompat.ts  → Synthetic (and any future OpenAI-shaped /v1/models)
 *   - deepinfra.ts     → DeepInfra (richer /models/list + /models/{name})
 *   - staticCatalog.ts → MiniMax (no list endpoint; JSON file fallback)
 *
 * The strategy is stateless — every method takes the API key (or null when
 * none is set) and returns a Promise. Caching, single-flight, and SSE
 * relay are the catalog façade's responsibility (`catalog.ts`).
 */

import type {
  ProviderId,
  RemoteModelCapabilities,
  RemoteModelEnrichment,
} from "@bonobo/shared-schemas";
import type { CatalogResult, ProbeResult } from "../types.js";

export interface ProviderCatalogStrategy {
  readonly providerId: ProviderId;

  /**
   * Fetch the full catalog. Strategies that return `upstream: "live"` MUST
   * have produced data via a live network call; static fallback paths must
   * set `upstream: "static-fallback"` and include a warning.
   *
   * @param apiKey — `null` if no key is configured. Strategies that require
   *                 a key to list catalog (Synthetic, DeepInfra) should
   *                 throw or return an empty catalog with a warning. Static
   *                 strategies ignore the key.
   */
  fetchCatalog(apiKey: string | null): Promise<CatalogResult>;

  /**
   * Optional per-model detail probe. Used by `GET
   * /api/remote-models/providers/:providerId/models/:modelId` to fill in
   * fields that the bulk catalog doesn't expose (e.g. DeepInfra's
   * per-model schema list). Strategies that don't have a richer detail
   * endpoint can omit this.
   */
  fetchModelDetail?(
    apiKey: string | null,
    modelId: string,
  ): Promise<{
    capabilities: Partial<RemoteModelCapabilities>;
    deprecated?: boolean;
    replacedBy?: string | null;
    /** Provider-specific extras the catalog list doesn't surface (version,
     *  quantization, mmlu score, schema keys, cover image, featured flag).
     *  Returned `null` when the provider has no richer per-model metadata. */
    enrichment?: RemoteModelEnrichment | null;
  } | null>;

  /**
   * Connectivity + quota probe. Called when the key is set/changed and on
   * settings-drawer refresh. Should NOT throw on auth errors — return
   * `{ ok: false, reason }` instead.
   */
  probeConnectivity(apiKey: string): Promise<ProbeResult>;

  /**
   * Normalize whatever raw id the provider uses into the canonical id we
   * store in SQLite and send back as `chat/completions.model`. Strategies
   * that have no transformation should return the input unchanged.
   *
   * Examples:
   *   Synthetic:  "hf:Qwen/Qwen3.5-397B-A17B" → "Qwen/Qwen3.5-397B-A17B"
   *   DeepInfra:  unchanged
   *   MiniMax:    unchanged
   */
  normalizeId(rawId: string): string;

  /**
   * Capability inference from a raw catalog entry. Called by the catalog
   * façade BEFORE applying static-overrides. Each populated field here
   * gets `capabilitySource: "provider"`; missing fields fall through to
   * static-overrides (`"static-override"`) and finally heuristics
   * (`"fallback"`).
   */
  inferCapabilities(raw: unknown): Partial<RemoteModelCapabilities>;
}
