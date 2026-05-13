/**
 * DeepInfra strategy.
 *
 * DeepInfra exposes two useful endpoints:
 *
 *   GET /models/list           — bulk catalog with rich fields (pricing,
 *                                deprecated, replaced_by, max_tokens, …)
 *   GET /models/{model_name}   — per-model detail; only here can we see the
 *                                `schemas` array that proves the model
 *                                supports the `openai-chat-completions`
 *                                interface.
 *
 * They also speak OpenAI-compatible at /v1/openai/models, but the generic
 * `openaiCompat` strategy already covers that shape — DeepInfra deserves
 * its own strategy because the native endpoints carry capability data the
 * compat shim drops on the floor.
 *
 * Pricing conversion: DeepInfra reports cents-per-token. Our wire contract
 * is USD-per-million-tokens, so the multiplier is `* 1e4`
 * (cents_per_token * 1e6 / 100 = cents_per_token * 1e4).
 *
 *   cents_per_input_token = 0.000005   →   $0.05 / 1M tokens
 */

import type {
  ProviderId,
  RemoteModel,
  RemoteModelCapabilities,
  RemoteModelEnrichment,
  RemoteModelPricing,
} from "@bonobo/shared-schemas";
import type { CatalogResult, ProbeResult } from "../types.js";
import type { ProviderCatalogStrategy } from "./strategy.js";

const BASE_URL = "https://api.deepinfra.com";
const LIST_PATH = "/models/list";

/** Subset of `/models/list` row fields we actually consume. */
interface DeepInfraListRow {
  model_name?: string;
  type?: string;
  reported_type?: string;
  description?: string | null;
  cover_img_url?: string | null;
  tags?: string[];
  pricing?: DeepInfraPricing | null;
  max_tokens?: number | null;
  replaced_by?: string | null;
  deprecated?: number | null;
  quantization?: string | null;
  mmlu?: number | null;
  expected?: unknown;
  private?: boolean;
  is_partner?: boolean;
}

interface DeepInfraSchemaVariant {
  key?: string;
  [k: string]: unknown;
}

/** Subset of `/models/{name}` (`ModelInfoOut`) fields we consume. */
interface DeepInfraModelDetail {
  model_name?: string;
  type?: string;
  tags?: string[];
  reported_type?: string;
  version?: string | null;
  description?: string | null;
  featured?: boolean;
  public?: boolean;
  deprecated?: number | null;
  pricing?: DeepInfraPricing | null;
  max_tokens?: number | null;
  max_output_tokens?: number | null;
  replaced_by?: string | null;
  in_fields?: unknown;
  schemas?: DeepInfraSchemaVariant[];
  quantization?: string | null;
  mmlu?: number | null;
  cover_img_url?: string | null;
}

/**
 * Pricing union — DeepInfra calls it `ModelPricing`. We only know how to
 * convert the `tokens` variant into `RemoteModelPricing`; everything else
 * (time-based, uptime, …) falls through to `null`.
 */
type DeepInfraPricing =
  | {
      type: "tokens";
      cents_per_input_token?: number | null;
      cents_per_output_token?: number | null;
    }
  | { type: string; [k: string]: unknown };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function authHeaders(apiKey: string | null): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

function tagsContainVision(tags: string[] | undefined): boolean {
  if (!tags) return false;
  for (const tag of tags) {
    const t = String(tag).toLowerCase();
    if (t.includes("vision") || t.includes("multimodal")) return true;
  }
  return false;
}

function descriptionMentionsVision(description: string | null | undefined): boolean {
  if (!description) return false;
  return description.toLowerCase().includes("vision");
}

function convertPricing(
  pricing: DeepInfraPricing | null | undefined,
): RemoteModelPricing | null {
  if (!pricing || typeof pricing !== "object") return null;
  if ((pricing as { type?: string }).type !== "tokens") return null;
  const p = pricing as {
    cents_per_input_token?: number | null;
    cents_per_output_token?: number | null;
  };
  const input =
    typeof p.cents_per_input_token === "number"
      ? p.cents_per_input_token * 1e4
      : null;
  const output =
    typeof p.cents_per_output_token === "number"
      ? p.cents_per_output_token * 1e4
      : null;
  if (input === null && output === null) return null;
  return { inputPerMillion: input, outputPerMillion: output };
}

function inferCapabilitiesFromRow(
  row: DeepInfraListRow,
): Partial<RemoteModelCapabilities> {
  const contextLength =
    typeof row.max_tokens === "number" && row.max_tokens > 0
      ? row.max_tokens
      : null;
  return {
    contextLength,
    maxOutputTokens: contextLength,
    supportsVision:
      tagsContainVision(row.tags) || descriptionMentionsVision(row.description),
    supportsTools: true,
    supportsThinking: false,
    pricing: convertPricing(row.pricing),
    tier: null,
  };
}

function buildCapabilities(
  partial: Partial<RemoteModelCapabilities>,
): RemoteModelCapabilities {
  return {
    contextLength: partial.contextLength ?? null,
    maxOutputTokens: partial.maxOutputTokens ?? null,
    supportsVision: partial.supportsVision ?? false,
    supportsTools: partial.supportsTools ?? false,
    supportsThinking: partial.supportsThinking ?? false,
    pricing: partial.pricing ?? null,
    tier: partial.tier ?? null,
  };
}

export class DeepInfraStrategy implements ProviderCatalogStrategy {
  readonly providerId: ProviderId = "deepinfra";

  async fetchCatalog(apiKey: string | null): Promise<CatalogResult> {
    const fetchedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}${LIST_PATH}`, {
        method: "GET",
        headers: { Accept: "application/json", ...authHeaders(apiKey) },
      });
    } catch (err) {
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [
          `DeepInfra catalog network error: ${(err as Error).message}`,
        ],
      };
    }

    if (!response.ok) {
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [`DeepInfra catalog returned ${response.status}`],
      };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (err) {
      return {
        models: [],
        fetchedAt,
        upstream: "live",
        warnings: [
          `DeepInfra catalog JSON parse error: ${(err as Error).message}`,
        ],
      };
    }

    const rows = asArray<DeepInfraListRow>(payload);
    const warnings: string[] = [];
    const models: RemoteModel[] = [];

    for (const raw of rows) {
      if (!isObject(raw)) continue;
      const row = raw as DeepInfraListRow;
      if (row.type !== "text-generation") continue;

      const rawId = typeof row.model_name === "string" ? row.model_name : "";
      if (!rawId) continue;
      const modelId = this.normalizeId(rawId);
      const capabilities = buildCapabilities(inferCapabilitiesFromRow(row));

      const model: RemoteModel = {
        providerId: this.providerId,
        modelId,
        displayLabel: modelId,
        description:
          typeof row.description === "string" && row.description.length > 0
            ? row.description
            : null,
        capabilities,
        capabilitySource: "provider",
        deprecated: row.deprecated === 1,
        replacedBy:
          typeof row.replaced_by === "string" && row.replaced_by.length > 0
            ? row.replaced_by
            : null,
        enabled: false,
        presetId: null,
        firstSeenAt: fetchedAt,
        lastSeenAt: fetchedAt,
        enabledAt: null,
      };
      models.push(model);
    }

    return { models, fetchedAt, upstream: "live", warnings };
  }

  async fetchModelDetail(
    apiKey: string | null,
    modelId: string,
  ): Promise<{
    capabilities: Partial<RemoteModelCapabilities>;
    deprecated?: boolean;
    replacedBy?: string | null;
    enrichment?: RemoteModelEnrichment | null;
  } | null> {
    const url = `${BASE_URL}/models/${encodeURIComponent(modelId)}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json", ...authHeaders(apiKey) },
      });
    } catch {
      return null;
    }

    if (response.status === 404) return null;
    if (!response.ok) return null;

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return null;
    }
    if (!isObject(payload)) return null;

    const detail = payload as DeepInfraModelDetail;
    const schemas = asArray<DeepInfraSchemaVariant>(detail.schemas);
    const supportsTools = schemas.some(
      (s) => isObject(s) && s.key === "openai-chat-completions",
    );

    const contextLength =
      typeof detail.max_tokens === "number" && detail.max_tokens > 0
        ? detail.max_tokens
        : null;
    const maxOutputTokens =
      typeof detail.max_output_tokens === "number" &&
      detail.max_output_tokens > 0
        ? detail.max_output_tokens
        : contextLength;

    const supportsVision =
      tagsContainVision(detail.tags) ||
      descriptionMentionsVision(detail.description);

    const capabilities: Partial<RemoteModelCapabilities> = {
      contextLength,
      maxOutputTokens,
      supportsVision,
      supportsTools,
      supportsThinking: false,
      pricing: convertPricing(detail.pricing),
      tier: null,
    };

    const enrichment: RemoteModelEnrichment = {
      version:
        typeof detail.version === "string" && detail.version.length > 0
          ? detail.version
          : null,
      quantization:
        typeof detail.quantization === "string" && detail.quantization.length > 0
          ? detail.quantization
          : null,
      mmlu: typeof detail.mmlu === "number" ? detail.mmlu : null,
      schemas: schemas
        .map((s) => (isObject(s) && typeof s.key === "string" ? s.key : ""))
        .filter((k): k is string => k.length > 0),
      coverImageUrl:
        typeof detail.cover_img_url === "string" && detail.cover_img_url.length > 0
          ? detail.cover_img_url
          : null,
      featured: detail.featured === true,
    };

    return {
      capabilities,
      deprecated: detail.deprecated === 1,
      replacedBy:
        typeof detail.replaced_by === "string" && detail.replaced_by.length > 0
          ? detail.replaced_by
          : null,
      enrichment,
    };
  }

  async probeConnectivity(apiKey: string): Promise<ProbeResult> {
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}${LIST_PATH}`, {
        method: "GET",
        headers: { Accept: "application/json", ...authHeaders(apiKey) },
      });
    } catch {
      return { ok: false, reason: "Upstream unavailable" };
    }

    if (response.status === 200) return { ok: true };
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "Invalid API key" };
    }
    return { ok: false, reason: "Upstream unavailable" };
  }

  normalizeId(rawId: string): string {
    return rawId;
  }

  inferCapabilities(raw: unknown): Partial<RemoteModelCapabilities> {
    if (!isObject(raw)) return {};
    return inferCapabilitiesFromRow(raw as DeepInfraListRow);
  }
}
