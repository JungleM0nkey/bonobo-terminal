/**
 * AnthropicStrategy — Claude catalog & connectivity probe.
 *
 * Anthropic does not publicly document a `GET /v1/models` list endpoint
 * (the path returns 404 for valid keys, which we treat as "key is good but
 * no model listing"). Catalog therefore comes from the static JSON snapshot
 * in `server/data/static-catalogs/anthropic.json`; only `probeConnectivity`
 * hits the live API.
 *
 * The catalog is delegated to a `StaticCatalogStrategy` instance so all the
 * runtime defaulting (`firstSeenAt`/`enabled`/`presetId`/etc.) and Zod
 * validation against `StaticCatalogFileSchema` come for free.
 */

import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../../config/paths.js";
import type {
  ProviderId,
  RemoteModelCapabilities,
} from "@bonobo/shared-schemas";
import type { CatalogResult, ProbeResult } from "../types.js";
import type { ProviderCatalogStrategy } from "./strategy.js";
import { StaticCatalogStrategy } from "./staticCatalog.js";

const ANTHROPIC_API_BASE = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION = "2023-06-01";

export class AnthropicStrategy implements ProviderCatalogStrategy {
  readonly providerId: ProviderId = "anthropic";
  readonly #static: StaticCatalogStrategy;

  constructor() {
    this.#static = new StaticCatalogStrategy({
      providerId: "anthropic",
      catalogPath: join(SERVER_DATA_DIR, "static-catalogs", "anthropic.json"),
      // Keep deprecated 3.5 entries visible so users can still pick them if
      // they've enabled them previously; the `deprecated` flag surfaces in
      // the UI as a label.
      dropDeprecated: false,
    });
  }

  async fetchCatalog(apiKey: string | null): Promise<CatalogResult> {
    // Anthropic has no usable list endpoint — return the static snapshot.
    // `probeConnectivity` is where we exercise the API key.
    return this.#static.fetchCatalog(apiKey);
  }

  async probeConnectivity(apiKey: string): Promise<ProbeResult> {
    if (!apiKey) {
      return { ok: false, reason: "No API key configured" };
    }

    // Hit `/v1/models`. Anthropic returns 404 here for valid keys (no listing
    // endpoint), 401 for bad keys, and 5xx on overload. Any non-auth non-5xx
    // response — including the 404 — means the credential reached an
    // authenticated surface.
    let response: Response;
    try {
      response = await fetch(`${ANTHROPIC_API_BASE}/models`, {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
          Accept: "application/json",
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return { ok: false, reason: `Connection failed: ${reason}` };
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "Invalid API key" };
    }
    // 529 is Anthropic's bespoke overload status; 5xx is generic upstream
    // failure. Both mean "can't tell if the key is good right now".
    if (response.status === 529 || response.status >= 500) {
      return { ok: false, reason: `Anthropic unavailable (HTTP ${response.status})` };
    }
    return { ok: true };
  }

  normalizeId(rawId: string): string {
    // Anthropic model ids (`claude-opus-4-7`, `claude-3-5-haiku-20241022`)
    // are already canonical; no transformation needed.
    return rawId;
  }

  inferCapabilities(raw: unknown): Partial<RemoteModelCapabilities> {
    // Static entries are the source of truth — delegate.
    return this.#static.inferCapabilities(raw);
  }
}
