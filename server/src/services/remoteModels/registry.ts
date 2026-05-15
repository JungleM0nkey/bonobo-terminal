/**
 * Static registry of known remote providers — single source of truth.
 *
 * Replaces the split between `apiKeyStore.PROVIDERS` and the inline
 * `synthetic`/`deepinfra`/`minimax` arrays in `model-presets.json`. The
 * `seed.ts` startup hook copies these into `remote_providers` rows on
 * first boot.
 *
 * Adding a new provider:
 *   1. Append a `ProviderRegistration` here.
 *   2. Make sure its `apiKeyEnv` is in `ALLOWED_API_KEY_ENVS` in
 *      `config/modelPresets.ts`.
 *   3. If it's a static-catalog provider, ship a JSON file in
 *      `server/data/static-catalogs/<providerId>.json`.
 */

import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import type {
  ProviderId,
  CatalogStrategy,
} from "@bonobo/shared-schemas";
import { OpenAICompatStrategy } from "./strategies/openaiCompat.js";
import { DeepInfraStrategy } from "./strategies/deepinfra.js";
import { StaticCatalogStrategy } from "./strategies/staticCatalog.js";
import { AnthropicStrategy } from "./strategies/anthropic.js";
import type { ProviderCatalogStrategy } from "./strategies/strategy.js";

export interface ProviderRegistration {
  providerId: ProviderId;
  displayName: string;
  baseUrl: string;
  catalogUrl: string | null;
  /** Public documentation URL surfaced as an outbound link in the Remote
   *  tab provider header. `null` hides the icon. */
  docsUrl: string | null;
  apiKeyEnv: string;
  strategy: CatalogStrategy;
}

export const PROVIDER_REGISTRATIONS: ProviderRegistration[] = [
  {
    providerId: "synthetic",
    displayName: "Synthetic",
    // /openai/v1 is the canonical OpenAI-compat surface (carries /models).
    // The legacy `/v1` alias may still answer chat-completions today; the
    // seed step probes both during migration.
    baseUrl: "https://api.synthetic.new/openai/v1",
    catalogUrl: "https://api.synthetic.new/openai/v1/models",
    docsUrl: "https://docs.synthetic.new",
    apiKeyEnv: "SYNTHETIC_API_KEY",
    strategy: "openaiCompat",
  },
  {
    providerId: "deepinfra",
    displayName: "DeepInfra",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    // DeepInfra's richer native catalog lives under /models/list (no /v1).
    catalogUrl: "https://api.deepinfra.com/models/list",
    docsUrl: "https://deepinfra.com/docs",
    apiKeyEnv: "DEEPINFRA_API_KEY",
    strategy: "deepinfra",
  },
  {
    providerId: "minimax",
    displayName: "MiniMax",
    // China endpoint preserved for current users; international migration
    // (`api.minimax.io`) is a separate config flag.
    baseUrl: "https://api.minimaxi.com/v1",
    catalogUrl: null,
    docsUrl: "https://www.minimaxi.com/document",
    apiKeyEnv: "MINIMAX_API_KEY",
    strategy: "static",
  },
  {
    providerId: "anthropic",
    displayName: "Anthropic",
    // baseUrl is the canonical Messages API root. The OpenAI-style
    // `/chat/completions` suffix is NOT appended; the bonobo Anthropic
    // adapter routes to `/v1/messages` directly.
    baseUrl: "https://api.anthropic.com/v1",
    // Anthropic has no documented public `/v1/models` listing endpoint.
    // The strategy uses a static catalog snapshot; `probeConnectivity`
    // hits `/v1/models` to validate the key (404 = key valid).
    catalogUrl: null,
    docsUrl: "https://docs.anthropic.com",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    strategy: "anthropicNative",
  },
];

/**
 * Lazy strategy instance cache — instantiated on first lookup. Strategies
 * hold no per-key state, so a single instance per provider is reusable
 * across requests and across keys.
 */
const strategyCache = new Map<ProviderId, ProviderCatalogStrategy>();

export function getStrategy(providerId: ProviderId): ProviderCatalogStrategy {
  const cached = strategyCache.get(providerId);
  if (cached) return cached;

  const reg = PROVIDER_REGISTRATIONS.find((p) => p.providerId === providerId);
  if (!reg) {
    throw new Error(`Unknown providerId: ${providerId}`);
  }

  let strategy: ProviderCatalogStrategy;
  switch (reg.strategy) {
    case "openaiCompat":
      strategy = new OpenAICompatStrategy({
        providerId: reg.providerId,
        baseUrl: reg.baseUrl,
        catalogUrl: reg.catalogUrl ?? undefined,
        // Synthetic-specific quota endpoint; harmless on other providers
        // since the strategy treats it as best-effort.
        quotaUrl:
          reg.providerId === "synthetic"
            ? "https://api.synthetic.new/v2/quotas"
            : undefined,
      });
      break;
    case "deepinfra":
      strategy = new DeepInfraStrategy();
      break;
    case "static":
      strategy = new StaticCatalogStrategy({
        providerId: reg.providerId,
        catalogPath: join(
          SERVER_DATA_DIR,
          "static-catalogs",
          `${reg.providerId}.json`,
        ),
        // MiniMax retired several models; keep them in the JSON snapshot
        // for audit purposes but don't surface them in the catalog. Other
        // static providers (none today) opt in explicitly.
        dropDeprecated: reg.providerId === "minimax",
      });
      break;
    case "anthropicNative":
      strategy = new AnthropicStrategy();
      break;
  }

  strategyCache.set(providerId, strategy);
  return strategy;
}

export function getRegistration(
  providerId: ProviderId,
): ProviderRegistration | null {
  return (
    PROVIDER_REGISTRATIONS.find((p) => p.providerId === providerId) ?? null
  );
}

/** Reset cache — test seam only. */
export function __resetStrategyCacheForTests(): void {
  strategyCache.clear();
}
