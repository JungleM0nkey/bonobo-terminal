/**
 * SQLite-backed store for remote (cloud) provider catalogs.
 *
 * Two tables, both co-located in `model-portal.db` and owned by the v2
 * migration in `modelPortalStore.ts`:
 *   - `remote_providers` — one row per provider id (synthetic, deepinfra, …)
 *   - `remote_models`    — composite-key (provider_id, model_id) catalog rows
 *
 * Why share the DB with installed local models? Both surfaces are flavors of
 * "the model portal" and the user-facing `/api/remote-models/*` lives in the
 * same routes domain bucket. A single file keeps backups, WAL, and PRAGMA
 * `user_version` coherent.
 *
 * This module is pure CRUD against `getModelPortalDb()`; migrations and the
 * lifecycle of the underlying `Database` instance live in
 * `modelPortalStore.ts`. The Phase 2 catalog façade is the only intended
 * caller.
 */

import {
  __setDbPathForTest as __setSharedDbPathForTest,
  closeModelPortalStore,
  getModelPortalDb,
} from "./modelPortalStore.js";
import type {
  CatalogStrategy,
  ProviderId,
  RemoteModel,
  Tier,
  CapabilitySource,
  RemoteProvider,
} from "@bonobo/shared-schemas";

// ──────────────────────────────────────────────────────────────────
// Test helpers — re-exported so test files have a single import point.
// ──────────────────────────────────────────────────────────────────

/**
 * Test-only: route every store rooted at `model-portal.db` to a fresh path.
 *
 * Both `modelPortalStore` and `remoteModelsStore` share the same singleton;
 * pointing one at a fresh file resets both. Tests for either store should
 * call this in `beforeEach`.
 */
export const __setDbPathForTest = __setSharedDbPathForTest;

/** Close the shared store. */
export const closeRemoteModelsStore = closeModelPortalStore;

// ──────────────────────────────────────────────────────────────────
// Provider rows
// ──────────────────────────────────────────────────────────────────

interface ProviderRow {
  provider_id: string;
  display_name: string;
  base_url: string;
  catalog_url: string | null;
  docs_url: string | null;
  api_key_env: string;
  strategy: string;
  last_fetched_at: number | null;
  last_fetch_error: string | null;
}

/** `keySet` is derived at read time from the env, so it's intentionally absent. */
type StoredProvider = Omit<RemoteProvider, "keySet">;

function rowToProvider(r: ProviderRow): StoredProvider {
  return {
    providerId: r.provider_id as ProviderId,
    displayName: r.display_name,
    baseUrl: r.base_url,
    catalogUrl: r.catalog_url,
    docsUrl: r.docs_url,
    apiKeyEnv: r.api_key_env,
    strategy: r.strategy as CatalogStrategy,
    lastFetchedAt: r.last_fetched_at,
    lastFetchError: r.last_fetch_error,
  };
}

export function upsertProvider(p: RemoteProvider): void {
  // `keySet` is *not* persisted — derived from process.env at read time.
  getModelPortalDb().run(
    `INSERT OR REPLACE INTO remote_providers
       (provider_id, display_name, base_url, catalog_url, docs_url,
        api_key_env, strategy, last_fetched_at, last_fetch_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.providerId,
      p.displayName,
      p.baseUrl,
      p.catalogUrl,
      p.docsUrl,
      p.apiKeyEnv,
      p.strategy,
      p.lastFetchedAt,
      p.lastFetchError,
    ],
  );
}

/**
 * Reconcile static provider columns (display_name, base_url, catalog_url,
 * docs_url, api_key_env, strategy) from the canonical registry without
 * disturbing runtime state (`last_fetched_at`, `last_fetch_error`). Used
 * by `ensureProvidersSeeded` so registry edits propagate to existing
 * rows on the next boot.
 */
export function upsertProviderStatic(
  p: Omit<RemoteProvider, "keySet" | "lastFetchedAt" | "lastFetchError">,
): void {
  getModelPortalDb().run(
    `INSERT INTO remote_providers
       (provider_id, display_name, base_url, catalog_url, docs_url,
        api_key_env, strategy, last_fetched_at, last_fetch_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)
     ON CONFLICT (provider_id) DO UPDATE SET
       display_name = excluded.display_name,
       base_url     = excluded.base_url,
       catalog_url  = excluded.catalog_url,
       docs_url     = excluded.docs_url,
       api_key_env  = excluded.api_key_env,
       strategy     = excluded.strategy`,
    [
      p.providerId,
      p.displayName,
      p.baseUrl,
      p.catalogUrl,
      p.docsUrl,
      p.apiKeyEnv,
      p.strategy,
    ],
  );
}

export function listProviders(): StoredProvider[] {
  const rows = getModelPortalDb()
    .query("SELECT * FROM remote_providers ORDER BY provider_id ASC")
    .all() as ProviderRow[];
  return rows.map(rowToProvider);
}

export function getProvider(providerId: ProviderId): StoredProvider | null {
  const row = getModelPortalDb()
    .query("SELECT * FROM remote_providers WHERE provider_id = ?")
    .get(providerId) as ProviderRow | null;
  return row ? rowToProvider(row) : null;
}

export function setProviderFetchState(
  providerId: ProviderId,
  fetchedAt: number | null,
  error: string | null,
): void {
  getModelPortalDb().run(
    `UPDATE remote_providers
        SET last_fetched_at = ?, last_fetch_error = ?
      WHERE provider_id = ?`,
    [fetchedAt, error, providerId],
  );
}

// ──────────────────────────────────────────────────────────────────
// Model rows
// ──────────────────────────────────────────────────────────────────

interface ModelRow {
  provider_id: string;
  model_id: string;
  display_label: string;
  description: string | null;
  context_length: number | null;
  max_output_tokens: number | null;
  supports_vision: number;
  supports_tools: number;
  supports_thinking: number;
  pricing_input_per_million: number | null;
  pricing_output_per_million: number | null;
  tier: string | null;
  deprecated: number;
  replaced_by: string | null;
  capability_source: string;
  raw_metadata: string;
  enabled: number;
  preset_id: string | null;
  enabled_at: number | null;
  first_seen_at: number;
  last_seen_at: number;
}

function rowToModel(r: ModelRow): RemoteModel {
  const hasPricing =
    r.pricing_input_per_million !== null ||
    r.pricing_output_per_million !== null;
  return {
    providerId: r.provider_id as ProviderId,
    modelId: r.model_id,
    displayLabel: r.display_label,
    description: r.description,
    capabilities: {
      contextLength: r.context_length,
      maxOutputTokens: r.max_output_tokens,
      supportsVision: r.supports_vision === 1,
      supportsTools: r.supports_tools === 1,
      supportsThinking: r.supports_thinking === 1,
      pricing: hasPricing
        ? {
            inputPerMillion: r.pricing_input_per_million,
            outputPerMillion: r.pricing_output_per_million,
          }
        : null,
      tier: r.tier as Tier | null,
    },
    capabilitySource: r.capability_source as CapabilitySource,
    deprecated: r.deprecated === 1,
    replacedBy: r.replaced_by,
    enabled: r.enabled === 1,
    presetId: r.preset_id,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    enabledAt: r.enabled_at,
  };
}

export function upsertModel(m: RemoteModel): void {
  // ON CONFLICT preserves user-owned columns (`enabled`, `preset_id`,
  // `enabled_at`) and the original `first_seen_at`. `last_seen_at` always
  // bumps so `pruneStaleModels()` can detect rows the catalog dropped.
  // `raw_metadata` is opaque to us — strategies serialize the upstream
  // payload they parsed so debug surfaces don't lose fidelity.
  getModelPortalDb().run(
    `INSERT INTO remote_models
       (provider_id, model_id, display_label, description, context_length,
        max_output_tokens, supports_vision, supports_tools, supports_thinking,
        pricing_input_per_million, pricing_output_per_million, tier,
        deprecated, replaced_by, capability_source, raw_metadata,
        enabled, preset_id, enabled_at, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider_id, model_id) DO UPDATE SET
       display_label              = excluded.display_label,
       description                = excluded.description,
       context_length             = excluded.context_length,
       max_output_tokens          = excluded.max_output_tokens,
       supports_vision            = excluded.supports_vision,
       supports_tools             = excluded.supports_tools,
       supports_thinking          = excluded.supports_thinking,
       pricing_input_per_million  = excluded.pricing_input_per_million,
       pricing_output_per_million = excluded.pricing_output_per_million,
       tier                       = excluded.tier,
       deprecated                 = excluded.deprecated,
       replaced_by                = excluded.replaced_by,
       capability_source          = excluded.capability_source,
       raw_metadata               = excluded.raw_metadata,
       last_seen_at               = excluded.last_seen_at`,
    [
      m.providerId,
      m.modelId,
      m.displayLabel,
      m.description,
      m.capabilities.contextLength,
      m.capabilities.maxOutputTokens,
      m.capabilities.supportsVision ? 1 : 0,
      m.capabilities.supportsTools ? 1 : 0,
      m.capabilities.supportsThinking ? 1 : 0,
      m.capabilities.pricing?.inputPerMillion ?? null,
      m.capabilities.pricing?.outputPerMillion ?? null,
      m.capabilities.tier,
      m.deprecated ? 1 : 0,
      m.replacedBy,
      m.capabilitySource,
      // raw_metadata is opaque pass-through; strategies feed JSON in.
      // We don't validate further — the schema egress check at the route
      // layer will catch drift.
      JSON.stringify({}),
      m.enabled ? 1 : 0,
      m.presetId,
      m.enabledAt,
      m.firstSeenAt,
      m.lastSeenAt,
    ],
  );
}

export function listModelsByProvider(providerId: ProviderId): RemoteModel[] {
  const rows = getModelPortalDb()
    .query(
      `SELECT * FROM remote_models
        WHERE provider_id = ?
        ORDER BY display_label ASC`,
    )
    .all(providerId) as ModelRow[];
  return rows.map(rowToModel);
}

export function listEnabledModels(): RemoteModel[] {
  const rows = getModelPortalDb()
    .query(
      `SELECT * FROM remote_models
        WHERE enabled = 1
        ORDER BY enabled_at DESC`,
    )
    .all() as ModelRow[];
  return rows.map(rowToModel);
}

export function getModel(
  providerId: ProviderId,
  modelId: string,
): RemoteModel | null {
  const row = getModelPortalDb()
    .query(
      "SELECT * FROM remote_models WHERE provider_id = ? AND model_id = ?",
    )
    .get(providerId, modelId) as ModelRow | null;
  return row ? rowToModel(row) : null;
}

export function setModelEnabled(
  providerId: ProviderId,
  modelId: string,
  enabled: boolean,
  presetId: string | null,
  enabledAt: number | null,
): void {
  getModelPortalDb().run(
    `UPDATE remote_models
        SET enabled = ?, preset_id = ?, enabled_at = ?
      WHERE provider_id = ? AND model_id = ?`,
    [enabled ? 1 : 0, presetId, enabledAt, providerId, modelId],
  );
}

export function setModelDeprecated(
  providerId: ProviderId,
  modelId: string,
  deprecated: boolean,
  replacedBy: string | null,
): void {
  getModelPortalDb().run(
    `UPDATE remote_models
        SET deprecated = ?, replaced_by = ?
      WHERE provider_id = ? AND model_id = ?`,
    [deprecated ? 1 : 0, replacedBy, providerId, modelId],
  );
}

/**
 * Delete catalog rows for `providerId` whose `last_seen_at` is older than
 * the most recent fetch AND that the user has NOT enabled. Enabled rows are
 * preserved across sunset so the user can read the deprecation in the UI
 * before opting back out.
 */
export function pruneStaleModels(
  providerId: ProviderId,
  fetchedAt: number,
): { pruned: number } {
  const result = getModelPortalDb().run(
    `DELETE FROM remote_models
      WHERE provider_id = ?
        AND enabled = 0
        AND last_seen_at < ?`,
    [providerId, fetchedAt],
  );
  return { pruned: result.changes };
}
