/**
 * Static catalog strategy.
 *
 * For providers that don't expose a machine-readable model list (e.g.
 * MiniMax — the canonical roster lives only in their docs site at
 * https://platform.minimax.io/docs/guides/models-intro), we ship a JSON
 * file under `server/data/static-catalogs/<provider>.json`, validate it
 * at construction time, and return it as a synthetic `CatalogResult`
 * tagged `upstream: "static-fallback"` with a warning so the UI can
 * flag the data as non-live.
 *
 * The strategy is provider-agnostic; pass `{ providerId, catalogPath }`
 * to reuse it for any future static-only provider.
 */

import { readFileSync } from "node:fs";
import { z } from "zod";

import {
  ProviderIdSchema,
  type ProviderId,
  type RemoteModel,
  type RemoteModelCapabilities,
} from "@bonobo/shared-schemas";

import type { CatalogResult, ProbeResult } from "../types.js";
import type { ProviderCatalogStrategy } from "./strategy.js";

// ──────────────────────────────────────────────────────────────────
// File schema
// ──────────────────────────────────────────────────────────────────

/**
 * Shape of one entry in `server/data/static-catalogs/<provider>.json`.
 * The runtime `RemoteModel` fields that are environment-dependent —
 * `firstSeenAt`/`lastSeenAt`/`enabled`/`presetId`/`enabledAt`/
 * `capabilitySource`/`pricing` — are NOT in the file; they get filled
 * in by `fetchCatalog`.
 */
const StaticCatalogEntrySchema = z.object({
  modelId: z.string().min(1),
  displayLabel: z.string().min(1),
  description: z.string().nullable(),
  contextLength: z.number().int().positive().nullable(),
  maxOutputTokens: z.number().int().positive().nullable(),
  supportsVision: z.boolean(),
  supportsTools: z.boolean(),
  supportsThinking: z.boolean(),
  deprecated: z.boolean(),
  replacedBy: z.string().nullable(),
  tier: z.enum(["always-on", "on-demand", "free", "paid"]).nullable(),
});
type StaticCatalogEntry = z.infer<typeof StaticCatalogEntrySchema>;

export const StaticCatalogFileSchema = z.object({
  /** ISO-ish date (e.g. "2026-04-27") of the last manual doc audit. */
  lastVerified: z.string().min(1),
  providerId: ProviderIdSchema,
  models: z.array(StaticCatalogEntrySchema).min(1),
});
export type StaticCatalogFile = z.infer<typeof StaticCatalogFileSchema>;

// ──────────────────────────────────────────────────────────────────
// Strategy
// ──────────────────────────────────────────────────────────────────

export interface StaticCatalogStrategyOptions {
  providerId: ProviderId;
  catalogPath: string;
  /**
   * Optional connectivity probe. If omitted, `probeConnectivity` reports
   * `ok: true` whenever an API key is set and `ok: false` otherwise; no
   * network call is made. Keeping this opt-in lets the catalog façade
   * decide whether to wire a real probe later (MiniMax has no documented
   * cheap probe — the current code abuses an empty-body 400 from
   * `chat/completions`, which we deliberately don't replicate here).
   */
  probeUrl?: string;
  probeMethod?: "GET" | "POST";
  /**
   * Skip entries flagged `deprecated: true` in the file. The JSON stays
   * the canonical doc-audit snapshot (so we still know which model ids
   * the provider has retired), but the catalog returned to the frontend
   * contains only currently-supported models. Used for MiniMax where
   * deprecated entries are noise rather than something a user might
   * still be running.
   */
  dropDeprecated?: boolean;
}

export class StaticCatalogStrategy implements ProviderCatalogStrategy {
  readonly providerId: ProviderId;
  readonly #catalogPath: string;
  readonly #probeUrl: string | null;
  readonly #probeMethod: "GET" | "POST";
  readonly #dropDeprecated: boolean;
  readonly #file: StaticCatalogFile;

  constructor(opts: StaticCatalogStrategyOptions) {
    this.providerId = opts.providerId;
    this.#catalogPath = opts.catalogPath;
    this.#probeUrl = opts.probeUrl ?? null;
    this.#probeMethod = opts.probeMethod ?? "GET";
    this.#dropDeprecated = opts.dropDeprecated ?? false;

    let raw: string;
    try {
      raw = readFileSync(opts.catalogPath, "utf8");
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `[staticCatalog:${opts.providerId}] failed to read ${opts.catalogPath}: ${reason}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `[staticCatalog:${opts.providerId}] invalid JSON at ${opts.catalogPath}: ${reason}`,
      );
    }

    const result = StaticCatalogFileSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `[staticCatalog:${opts.providerId}] schema mismatch at ${opts.catalogPath}: ${result.error.message}`,
      );
    }

    if (result.data.providerId !== opts.providerId) {
      throw new Error(
        `[staticCatalog:${opts.providerId}] file declares providerId="${result.data.providerId}" but strategy was configured for "${opts.providerId}"`,
      );
    }

    this.#file = result.data;
  }

  async fetchCatalog(_apiKey: string | null): Promise<CatalogResult> {
    const now = Date.now();
    const entries = this.#dropDeprecated
      ? this.#file.models.filter((e) => !e.deprecated)
      : this.#file.models;
    const models: RemoteModel[] = entries.map((entry) =>
      this.#toRemoteModel(entry, now),
    );

    return {
      models,
      fetchedAt: now,
      upstream: "static-fallback",
      warnings: [
        `No live catalog endpoint available; using static catalog from ${this.#catalogPath} (last verified ${this.#file.lastVerified}).`,
      ],
    };
  }

  async probeConnectivity(apiKey: string): Promise<ProbeResult> {
    if (!apiKey) {
      return { ok: false, reason: "No API key configured" };
    }

    if (!this.#probeUrl) {
      return { ok: true };
    }

    try {
      const res = await fetch(this.#probeUrl, {
        method: this.#probeMethod,
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      // Any non-5xx response means the credential reached an authenticated
      // surface. Auth errors (401/403) → not ok.
      if (res.status === 401 || res.status === 403) {
        return { ok: false, reason: `Auth rejected (HTTP ${res.status})` };
      }
      if (res.status >= 500) {
        return { ok: false, reason: `Upstream error (HTTP ${res.status})` };
      }
      return { ok: true };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return { ok: false, reason };
    }
  }

  normalizeId(rawId: string): string {
    return rawId;
  }

  inferCapabilities(raw: unknown): Partial<RemoteModelCapabilities> {
    // Static entries ARE the source of truth; just project the capability
    // fields out so the catalog façade tags them with "static-override".
    const parsed = StaticCatalogEntrySchema.safeParse(raw);
    if (!parsed.success) return {};
    const e = parsed.data;
    return {
      contextLength: e.contextLength,
      maxOutputTokens: e.maxOutputTokens,
      supportsVision: e.supportsVision,
      supportsTools: e.supportsTools,
      supportsThinking: e.supportsThinking,
      pricing: null,
      tier: e.tier,
    };
  }

  // ────────────────────────────────────────────────────────────────
  // helpers
  // ────────────────────────────────────────────────────────────────

  #toRemoteModel(entry: StaticCatalogEntry, now: number): RemoteModel {
    return {
      providerId: this.providerId,
      modelId: entry.modelId,
      displayLabel: entry.displayLabel,
      description: entry.description,
      capabilities: {
        contextLength: entry.contextLength,
        maxOutputTokens: entry.maxOutputTokens,
        supportsVision: entry.supportsVision,
        supportsTools: entry.supportsTools,
        supportsThinking: entry.supportsThinking,
        pricing: null,
        tier: entry.tier,
      },
      capabilitySource: "static-override",
      deprecated: entry.deprecated,
      replacedBy: entry.replacedBy,
      enabled: false,
      presetId: null,
      firstSeenAt: now,
      lastSeenAt: now,
      enabledAt: null,
    };
  }
}
