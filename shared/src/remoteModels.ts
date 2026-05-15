/**
 * Wire contracts for `/api/remote-models/*`.
 *
 * Mirrors the local-models pipeline (`shared/src/modelPortal.ts`) for cloud
 * providers. The server-side source of truth is
 * `server/src/services/remoteModels/`, persisted in the SQLite tables
 * `remote_providers` and `remote_models` (in the same `model-portal.db`).
 *
 * See `docs/roadmaps/remote-models-dynamic-fetch.md`.
 */

import { z } from "zod";

// ──────────────────────────────────────────────────────────────────
// Primitives
// ──────────────────────────────────────────────────────────────────

/**
 * Stable, lowercase identifier used as the SQLite primary-key prefix and
 * across the route surface. Add new providers by appending to this enum.
 */
export const ProviderIdSchema = z.enum(["synthetic", "deepinfra", "minimax", "anthropic"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/** Strategy name — selects the catalog-fetch implementation. */
export const CatalogStrategySchema = z.enum([
  "openaiCompat",
  "deepinfra",
  "static",
  "anthropicNative",
]);
export type CatalogStrategy = z.infer<typeof CatalogStrategySchema>;

/**
 * Provenance of each capability field on a {@link RemoteModel}. Surfaced in
 * the UI as a "?" tooltip when the value is `fallback` (heuristic).
 */
export const CapabilitySourceSchema = z.enum([
  "provider",         // came from the provider's catalog response
  "static-override",  // came from server/data/remote-capability-overrides.json
  "fallback",         // heuristic by model-name pattern
]);
export type CapabilitySource = z.infer<typeof CapabilitySourceSchema>;

/** Pricing tier classification — display-only, not used for billing math. */
export const TierSchema = z.enum(["always-on", "on-demand", "free", "paid"]);
export type Tier = z.infer<typeof TierSchema>;

// ──────────────────────────────────────────────────────────────────
// Provider
// ──────────────────────────────────────────────────────────────────

export const RemoteProviderSchema = z.object({
  providerId: ProviderIdSchema,
  displayName: z.string(),
  baseUrl: z.string().url(),
  catalogUrl: z.string().url().nullable(),
  /** Public documentation URL surfaced as an outbound link in the Remote
   *  tab provider header. Optional — providers without a docs link render
   *  no icon. */
  docsUrl: z.string().url().nullable(),
  apiKeyEnv: z.string(),
  strategy: CatalogStrategySchema,
  /** Unix ms; `null` until the first catalog fetch succeeds. */
  lastFetchedAt: z.number().nullable(),
  /** Last fetch error message, or `null` if last fetch succeeded. */
  lastFetchError: z.string().nullable(),
  /** True when an API key is currently set in the relevant env var. */
  keySet: z.boolean(),
});
export type RemoteProvider = z.infer<typeof RemoteProviderSchema>;

// ──────────────────────────────────────────────────────────────────
// Model capabilities
// ──────────────────────────────────────────────────────────────────

export const RemoteModelPricingSchema = z.object({
  /** USD per million input tokens, when known. */
  inputPerMillion: z.number().nullable(),
  /** USD per million output tokens, when known. */
  outputPerMillion: z.number().nullable(),
});
export type RemoteModelPricing = z.infer<typeof RemoteModelPricingSchema>;

export const RemoteModelCapabilitiesSchema = z.object({
  contextLength: z.number().nullable(),
  maxOutputTokens: z.number().nullable(),
  supportsVision: z.boolean(),
  supportsTools: z.boolean(),
  supportsThinking: z.boolean(),
  pricing: RemoteModelPricingSchema.nullable(),
  tier: TierSchema.nullable(),
});
export type RemoteModelCapabilities = z.infer<
  typeof RemoteModelCapabilitiesSchema
>;

// ──────────────────────────────────────────────────────────────────
// Model
// ──────────────────────────────────────────────────────────────────

export const RemoteModelSchema = z.object({
  providerId: ProviderIdSchema,
  /**
   * Canonical id the provider expects in `chat/completions.model`. Already
   * normalized (e.g. `hf:` prefix stripped on Synthetic).
   */
  modelId: z.string(),
  displayLabel: z.string(),
  description: z.string().nullable(),
  capabilities: RemoteModelCapabilitiesSchema,
  capabilitySource: CapabilitySourceSchema,
  /** True when the provider has marked this model deprecated/sunset. */
  deprecated: z.boolean(),
  /** Suggested replacement modelId when `deprecated`, else `null`. */
  replacedBy: z.string().nullable(),
  /** True when the user has opted this model into their picker. */
  enabled: z.boolean(),
  /** `findPreset()`-resolvable id, present only when `enabled`. */
  presetId: z.string().nullable(),
  /** Unix ms — when first observed in any catalog refresh. */
  firstSeenAt: z.number(),
  /** Unix ms — when most recently observed. Used for sunset detection. */
  lastSeenAt: z.number(),
  /** Unix ms — when the user enabled it, or `null` if never. */
  enabledAt: z.number().nullable(),
});
export type RemoteModel = z.infer<typeof RemoteModelSchema>;

// ──────────────────────────────────────────────────────────────────
// Egress responses
// ──────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────
// Per-model enrichment (detail endpoint only)
// ──────────────────────────────────────────────────────────────────

/**
 * Extra per-model metadata that only the per-model detail probe surfaces
 * (today: DeepInfra). All fields nullable so providers without a detail
 * endpoint (Synthetic, MiniMax) can return `enrichment: null` on the
 * detail wire shape without breaking consumers.
 */
export const RemoteModelEnrichmentSchema = z.object({
  /** Provider-reported model version string (e.g. "1.0.4"). */
  version: z.string().nullable(),
  /** Quantization method (e.g. "fp8", "awq"). */
  quantization: z.string().nullable(),
  /** MMLU benchmark score, 0..1. */
  mmlu: z.number().nullable(),
  /** API schema keys the model implements (e.g. "openai-chat-completions"). */
  schemas: z.array(z.string()),
  /** Provider artwork URL. */
  coverImageUrl: z.string().nullable(),
  /** Provider-marked as featured. */
  featured: z.boolean(),
});
export type RemoteModelEnrichment = z.infer<typeof RemoteModelEnrichmentSchema>;

/**
 * Detail-endpoint shape: catalog row + optional enrichment. Returned by
 * `GET /api/remote-models/providers/:providerId/models/:modelId`. Catalog
 * list responses stay on the lighter `RemoteModelSchema`.
 */
export const RemoteModelDetailSchema = RemoteModelSchema.extend({
  enrichment: RemoteModelEnrichmentSchema.nullable(),
});
export type RemoteModelDetail = z.infer<typeof RemoteModelDetailSchema>;

/** `GET /api/remote-models/providers` */
export const RemoteProviderListSchema = z.array(RemoteProviderSchema);
export type RemoteProviderList = z.infer<typeof RemoteProviderListSchema>;

/** `GET /api/remote-models/providers/:providerId/catalog` */
export const RemoteCatalogResponseSchema = z.object({
  providerId: ProviderIdSchema,
  models: z.array(RemoteModelSchema),
  fetchedAt: z.number(),
  /** Whether the data came from a live API call or a static-fallback file. */
  upstream: z.enum(["live", "static-fallback"]),
  warnings: z.array(z.string()),
});
export type RemoteCatalogResponse = z.infer<typeof RemoteCatalogResponseSchema>;

/** `GET /api/remote-models/enabled` */
export const RemoteEnabledModelListSchema = z.array(RemoteModelSchema);
export type RemoteEnabledModelList = z.infer<
  typeof RemoteEnabledModelListSchema
>;

/** `POST /api/remote-models/.../enable` response. */
export const RemoteEnableResponseSchema = z.object({
  presetId: z.string(),
  model: RemoteModelSchema,
});
export type RemoteEnableResponse = z.infer<typeof RemoteEnableResponseSchema>;

/** `GET /api/remote-models/providers/:providerId/quota` — strategy-defined. */
export const ProviderQuotaSchema = z.object({
  limit: z.number().nullable(),
  used: z.number().nullable(),
  renewsAt: z.string().nullable(), // ISO
  raw: z.record(z.unknown()).optional(),
});
export type ProviderQuota = z.infer<typeof ProviderQuotaSchema>;
