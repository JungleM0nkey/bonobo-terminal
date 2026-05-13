/**
 * OpenAICompatStrategy — generic catalog strategy for any provider that
 * exposes an OpenAI-shape `GET /v1/models` endpoint.
 *
 * Today's primary user is Synthetic (`https://api.synthetic.new/openai/v1`).
 * Future users will be OpenRouter, etc. The strategy is intentionally
 * provider-agnostic: anything Synthetic-specific (id prefix conventions,
 * quota endpoint shape) is gated behind plain optional config rather than
 * a subclass.
 *
 * The catalog facade (`catalog.ts`) is responsible for:
 *   - applying static-overrides AFTER `inferCapabilities()`,
 *   - reconciling the returned rows with SQLite,
 *   - assigning per-field `capabilitySource`.
 *
 * This file ONLY produces a normalized {@link RemoteModel} array with
 * `capabilitySource: "provider"` on the row level — every populated field
 * came from the provider response.
 */
import type {
  ProviderId,
  ProviderQuota,
  RemoteModel,
  RemoteModelCapabilities,
  RemoteModelPricing,
  Tier,
} from "@bonobo/shared-schemas";
import type { CatalogResult, ProbeResult } from "../types.js";
import type { ProviderCatalogStrategy } from "./strategy.js";

// Config

export interface OpenAICompatConfig {
  providerId: ProviderId;
  /** Base URL of the OpenAI-shape API (e.g. `https://api.synthetic.new/openai/v1`). */
  baseUrl: string;
  /** Optional override for the catalog endpoint. Defaults to `${baseUrl}/models`. */
  catalogUrl?: string;
  /** Optional provider-specific quota endpoint. Hit by `probeConnectivity`. */
  quotaUrl?: string;
}

// Raw provider shapes (best-effort — we treat unknown fields liberally)

interface RawCatalogEntry {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
  root?: string;
  parent?: string | null;
  metadata?: RawCatalogMetadata;
}

interface RawCatalogMetadata {
  description?: string;
  context_length?: number;
  max_tokens?: number;
  pricing?: RawPricing;
  tags?: string[];
  // Future-proofing: providers may eventually surface vision/tools flags.
  supports_vision?: boolean;
  supports_tools?: boolean;
  supports_thinking?: boolean;
  deprecated?: boolean;
  replaced_by?: string | null;
}

/**
 * Synthetic's pricing block isn't formally documented at the time of writing
 * (2026-04-27). We accept the most common variants and pick whichever is
 * present:
 *
 *   { input: number, output: number }                        // per-token
 *   { input_per_million: number, output_per_million: number }
 *   { prompt: number, completion: number }                   // per-token
 *
 * Conversion rule: any number < 1 is treated as a per-token rate (since
 * per-million prices for current LLMs are always >= $0.05 but never less
 * than $1-per-token), and we multiply by 1_000_000 to normalize to the
 * per-million unit our schema requires.
 */
interface RawPricing {
  input?: number;
  output?: number;
  input_per_million?: number;
  output_per_million?: number;
  prompt?: number;
  completion?: number;
}

interface RawCatalogResponse {
  object?: string;
  data?: RawCatalogEntry[];
}

interface RawQuotaResponse {
  limit?: number | null;
  requests?: number | null;
  used?: number | null;
  renewsAt?: string | null;
  renews_at?: string | null;
  [key: string]: unknown;
}

// Strategy

export class OpenAICompatStrategy implements ProviderCatalogStrategy {
  readonly providerId: ProviderId;
  private readonly baseUrl: string;
  private readonly catalogUrl: string;
  private readonly quotaUrl: string | null;

  constructor(config: OpenAICompatConfig) {
    this.providerId = config.providerId;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.catalogUrl = config.catalogUrl ?? `${this.baseUrl}/models`;
    this.quotaUrl = config.quotaUrl ?? null;
  }

  // fetchCatalog

  async fetchCatalog(apiKey: string | null): Promise<CatalogResult> {
    const fetchedAt = Date.now();

    if (apiKey == null) {
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: ["No API key configured for openaiCompat strategy"],
      };
    }

    let response: Response;
    try {
      response = await fetch(this.catalogUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [`Catalog fetch failed: ${reason}`],
      };
    }

    if (!response.ok) {
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [
          `Catalog fetch returned HTTP ${response.status} ${response.statusText}`,
        ],
      };
    }

    let body: RawCatalogResponse;
    try {
      body = (await response.json()) as RawCatalogResponse;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [`Catalog response was not valid JSON: ${reason}`],
      };
    }

    const entries = Array.isArray(body.data) ? body.data : [];
    const warnings: string[] = [];
    const models: RemoteModel[] = [];

    for (const entry of entries) {
      if (!entry || typeof entry.id !== "string" || entry.id.length === 0) {
        warnings.push("Skipped catalog entry with missing/invalid id");
        continue;
      }

      const modelId = this.normalizeId(entry.id);
      const partial = this.inferCapabilities(entry);
      const capabilities = composeCapabilities(partial);
      const description = entry.metadata?.description ?? null;

      models.push({
        providerId: this.providerId,
        modelId,
        displayLabel: modelId,
        description,
        capabilities,
        capabilitySource: "provider",
        deprecated: entry.metadata?.deprecated === true,
        replacedBy: entry.metadata?.replaced_by ?? null,
        enabled: false,
        presetId: null,
        firstSeenAt: fetchedAt,
        lastSeenAt: fetchedAt,
        enabledAt: null,
      });
    }

    return {
      models,
      fetchedAt,
      upstream: "live",
      warnings,
    };
  }

  // fetchModelDetail

  async fetchModelDetail(
    _apiKey: string | null,
    _modelId: string,
  ): Promise<null> {
    // OpenAI-shape /v1/models is one-shot — no richer per-model endpoint.
    return null;
  }

  // probeConnectivity

  async probeConnectivity(apiKey: string): Promise<ProbeResult> {
    if (this.quotaUrl != null) {
      return this.probeViaQuota(apiKey, this.quotaUrl);
    }
    return this.probeViaCatalog(apiKey);
  }

  private async probeViaQuota(
    apiKey: string,
    quotaUrl: string,
  ): Promise<ProbeResult> {
    let response: Response;
    try {
      response = await fetch(quotaUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      });
    } catch {
      return { ok: false, reason: "Connection failed" };
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "Invalid API key" };
    }
    if (response.status >= 500) {
      return { ok: false, reason: "Upstream unavailable" };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: `Quota probe returned HTTP ${response.status}`,
      };
    }

    let body: RawQuotaResponse;
    try {
      body = (await response.json()) as RawQuotaResponse;
    } catch {
      // Treat a 200 with non-JSON body as a successful probe with no quota.
      return { ok: true };
    }

    const quota = parseQuota(body);
    return { ok: true, quota };
  }

  private async probeViaCatalog(apiKey: string): Promise<ProbeResult> {
    let response: Response;
    try {
      response = await fetch(this.catalogUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      });
    } catch {
      return { ok: false, reason: "Connection failed" };
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "Invalid API key" };
    }
    if (response.status >= 500) {
      return { ok: false, reason: "Upstream unavailable" };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: `Catalog probe returned HTTP ${response.status}`,
      };
    }
    return { ok: true };
  }

  // normalizeId

  normalizeId(rawId: string): string {
    if (typeof rawId !== "string" || rawId.length === 0) {
      return rawId;
    }
    // Strip a leading `hf:` (case-insensitive) — Synthetic surfaces ids
    // as `hf:Qwen/Qwen3.5-397B-A17B`. We canonicalize on the bare id so
    // SQLite keys stay stable when Synthetic flips representation. As of
    // the May 2026 validation tightening, Synthetic REQUIRES the `hf:`
    // prefix on outgoing chat completion requests — `presetBridge.ts`
    // re-attaches it via `toWireModelId()`.
    const match = /^hf:/i.exec(rawId);
    if (match != null) {
      return rawId.slice(match[0].length);
    }
    return rawId;
  }

  // inferCapabilities

  inferCapabilities(raw: unknown): Partial<RemoteModelCapabilities> {
    if (!raw || typeof raw !== "object") {
      return {};
    }
    const entry = raw as RawCatalogEntry;
    const meta = entry.metadata;
    if (!meta || typeof meta !== "object") {
      return {};
    }

    const out: Partial<RemoteModelCapabilities> = {};

    if (typeof meta.context_length === "number" && meta.context_length > 0) {
      out.contextLength = meta.context_length;
    }
    if (typeof meta.max_tokens === "number" && meta.max_tokens > 0) {
      out.maxOutputTokens = meta.max_tokens;
    }

    const pricing = parsePricing(meta.pricing);
    if (pricing != null) {
      out.pricing = pricing;
    }

    const tier = parseTier(meta.tags);
    if (tier != null) {
      out.tier = tier;
    }

    if (typeof meta.supports_vision === "boolean") {
      out.supportsVision = meta.supports_vision;
    }
    if (typeof meta.supports_tools === "boolean") {
      out.supportsTools = meta.supports_tools;
    }
    if (typeof meta.supports_thinking === "boolean") {
      out.supportsThinking = meta.supports_thinking;
    }

    return out;
  }
}

// Helpers

/**
 * Compose a complete {@link RemoteModelCapabilities} from the partial that
 * `inferCapabilities` returns. Zod requires every field present, so we
 * fill defaults for anything the provider didn't expose:
 *   - numeric/object fields -> null
 *   - boolean fields -> safe defaults (false for vision/thinking, true for
 *     tools because OpenAI-shape implies the standard tool-calling API).
 *
 * The catalog facade overlays static-overrides AFTER this; static-overrides
 * fix the `supportsVision` blind-spot for Synthetic entries.
 */
function composeCapabilities(
  partial: Partial<RemoteModelCapabilities>,
): RemoteModelCapabilities {
  return {
    contextLength: partial.contextLength ?? null,
    maxOutputTokens: partial.maxOutputTokens ?? null,
    supportsVision: partial.supportsVision ?? false,
    supportsTools: partial.supportsTools ?? true,
    supportsThinking: partial.supportsThinking ?? false,
    pricing: partial.pricing ?? null,
    tier: partial.tier ?? null,
  };
}

/**
 * Pricing parser. See the {@link RawPricing} doc-comment for the variants
 * we handle. Returns `null` when no usable numbers are present.
 */
function parsePricing(raw: RawPricing | undefined): RemoteModelPricing | null {
  if (!raw || typeof raw !== "object") return null;

  const inputCandidate =
    pickNumber(raw.input_per_million) ??
    perTokenToPerMillion(pickNumber(raw.input)) ??
    perTokenToPerMillion(pickNumber(raw.prompt));
  const outputCandidate =
    pickNumber(raw.output_per_million) ??
    perTokenToPerMillion(pickNumber(raw.output)) ??
    perTokenToPerMillion(pickNumber(raw.completion));

  if (inputCandidate == null && outputCandidate == null) {
    return null;
  }
  return {
    inputPerMillion: inputCandidate ?? null,
    outputPerMillion: outputCandidate ?? null,
  };
}

function pickNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * If the value looks like a per-token rate (< 1 USD), scale to per-million.
 * Otherwise assume it's already per-million. The threshold of 1 USD safely
 * separates the two regimes for any plausible frontier-model price.
 */
function perTokenToPerMillion(value: number | null): number | null {
  if (value == null) return null;
  if (value < 1) return value * 1_000_000;
  return value;
}

function parseTier(tags: string[] | undefined): Tier | null {
  if (!Array.isArray(tags) || tags.length === 0) return null;
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    const normalized = tag.trim().toLowerCase();
    if (normalized === "always-on" || normalized === "always_on") {
      return "always-on";
    }
  }
  // Any tag set without an "always-on" marker -> on-demand.
  return "on-demand";
}

function parseQuota(body: RawQuotaResponse): ProviderQuota {
  const limit = pickNumber(body.limit);
  const used = pickNumber(body.requests) ?? pickNumber(body.used);
  const renewsAtRaw = body.renewsAt ?? body.renews_at ?? null;
  const renewsAt = typeof renewsAtRaw === "string" ? renewsAtRaw : null;
  return {
    limit,
    used,
    renewsAt,
    raw: body as Record<string, unknown>,
  };
}
