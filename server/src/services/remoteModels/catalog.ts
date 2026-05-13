/**
 * Catalog façade — public surface for everything the routes (and chat
 * resolution path) need to do with remote models.
 *
 * Composes:
 *   - registry.ts   (provider configs + strategy instances)
 *   - normalize.ts  (capability merging)
 *   - SQLite store  (remoteModelsStore.ts)
 *   - events.ts     (SSE relay)
 *
 * Concurrency model:
 *   - Per-provider single-flight `refreshCatalog` promise. A second caller
 *     while a refresh is in flight gets the same Promise — no parallel
 *     network calls, no thundering herd.
 *   - Token-gated `lastResults` write: a slow background refresh that
 *     started before a force-refresh can't clobber the newer result.
 *   - 6-hour TTL: `listCatalog` returns cached rows by default; pass
 *     `{ refresh: true }` (or wait until TTL expires) to refetch.
 */

import {
  getProvider,
  listProviders,
  setProviderFetchState,
  upsertProviderStatic,
  upsertModel,
  listModelsByProvider,
  listEnabledModels as storeListEnabledModels,
  getModel,
  setModelEnabled,
  setModelDeprecated,
  pruneStaleModels,
} from "../stores/remoteModelsStore.js";
import { getRegistration, getStrategy, PROVIDER_REGISTRATIONS } from "./registry.js";
import { mergeCapabilities } from "./normalize.js";
import {
  emitCatalogRefreshed,
  emitFetchError,
  emitModelDeprecated,
  emitModelDisabled,
  emitModelEnabled,
} from "./events.js";
import { remotePresetIdFor } from "./presetIds.js";
import type {
  ProviderId,
  RemoteModel,
  RemoteModelDetail,
  RemoteProvider,
  RemoteCatalogResponse,
} from "@bonobo/shared-schemas";

const TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

/** Per-provider single-flight tracker. */
const inflight = new Map<ProviderId, Promise<RemoteCatalogResponse>>();

/** Monotonic token per provider — guards against stale-write clobber. */
const fetchToken = new Map<ProviderId, number>();

function nextToken(providerId: ProviderId): number {
  const t = (fetchToken.get(providerId) ?? 0) + 1;
  fetchToken.set(providerId, t);
  return t;
}

function isStale(lastFetchedAt: number | null): boolean {
  if (lastFetchedAt === null) return true;
  return Date.now() - lastFetchedAt > TTL_MS;
}

function envKey(envVar: string): string | null {
  const v = process.env[envVar];
  return v && v.trim().length > 0 ? v.trim() : null;
}

// ──────────────────────────────────────────────────────────────────
// Providers
// ──────────────────────────────────────────────────────────────────

/**
 * List all known providers with current `keySet` derived from env.
 * The `keySet` field is *not* persisted — it's computed at read-time so
 * env-var changes (or runtime `PUT /api-key`) are immediately visible
 * without a DB write.
 */
export function listProvidersWithKeyState(): RemoteProvider[] {
  return listProviders().map((row) => ({
    ...row,
    keySet: envKey(row.apiKeyEnv) !== null,
  }));
}

export function getProviderWithKeyState(
  providerId: ProviderId,
): RemoteProvider | null {
  const row = getProvider(providerId);
  if (!row) return null;
  return { ...row, keySet: envKey(row.apiKeyEnv) !== null };
}

// ──────────────────────────────────────────────────────────────────
// Catalog
// ──────────────────────────────────────────────────────────────────

interface ListCatalogOptions {
  /** Force a live refresh even if cached rows are within TTL. */
  refresh?: boolean;
}

/**
 * List the catalog for a single provider. Triggers a background refresh
 * if cached rows are stale (or `refresh: true`). Returns whatever's
 * currently in SQLite immediately when fresh; awaits the refresh when
 * stale or forced.
 */
export async function listCatalog(
  providerId: ProviderId,
  opts: ListCatalogOptions = {},
): Promise<RemoteCatalogResponse> {
  const provider = getProvider(providerId);
  if (!provider) {
    throw new Error(`Unknown provider: ${providerId}`);
  }

  const stale = isStale(provider.lastFetchedAt);
  if (opts.refresh || stale) {
    return refreshCatalog(providerId);
  }

  // Serve cached rows. `fetchedAt` reflects the last successful refresh.
  const models = listModelsByProvider(providerId);
  return {
    providerId,
    models,
    fetchedAt: provider.lastFetchedAt ?? 0,
    upstream: "live",
    warnings: [],
  };
}

/**
 * Force a live refresh. Single-flight: concurrent callers receive the
 * same Promise. The strategy result is reconciled with persisted rows —
 * existing `enabled`/`presetId`/`first_seen_at` are preserved by the
 * store's ON CONFLICT clause; `last_seen_at` always advances.
 *
 * Models present in SQLite but NOT in the live response are pruned only
 * if they are not enabled; enabled models that disappear are flagged
 * deprecated instead and kept around for the user to disable manually.
 */
export async function refreshCatalog(
  providerId: ProviderId,
): Promise<RemoteCatalogResponse> {
  const existing = inflight.get(providerId);
  if (existing) return existing;

  const promise = (async (): Promise<RemoteCatalogResponse> => {
    const provider = getProvider(providerId);
    if (!provider) {
      throw new Error(`Unknown provider: ${providerId}`);
    }
    const reg = getRegistration(providerId);
    if (!reg) {
      throw new Error(`No registration for provider: ${providerId}`);
    }

    const apiKey = envKey(provider.apiKeyEnv);
    const strategy = getStrategy(providerId);
    const myToken = nextToken(providerId);

    let result: RemoteCatalogResponse;
    try {
      const raw = await strategy.fetchCatalog(apiKey);

      // Stale-token check — a newer refresh started while we were running.
      if (myToken !== fetchToken.get(providerId)) {
        // Don't write; let the newer call own the persistence.
        return {
          providerId,
          models: listModelsByProvider(providerId),
          fetchedAt: provider.lastFetchedAt ?? 0,
          upstream: raw.upstream,
          warnings: [...raw.warnings, "superseded-by-newer-refresh"],
        };
      }

      // Reconcile each model with the merge layer + persist.
      const persistedBefore = listModelsByProvider(providerId);
      const beforeIds = new Set(persistedBefore.map((m) => m.modelId));
      const seenIds = new Set<string>();
      let added = 0;
      let updated = 0;

      for (const m of raw.models) {
        const merged = mergeCapabilities(
          providerId,
          m.modelId,
          m.capabilities,
        );
        const persisted: RemoteModel = {
          ...m,
          capabilities: merged.capabilities,
          capabilitySource: merged.source,
          lastSeenAt: raw.fetchedAt,
        };
        upsertModel(persisted);
        seenIds.add(m.modelId);
        if (beforeIds.has(m.modelId)) {
          updated++;
        } else {
          added++;
        }
      }

      // Sunset detection — anything previously persisted but not in this
      // refresh either gets pruned (if disabled) or marked deprecated.
      let removed = 0;
      for (const old of persistedBefore) {
        if (seenIds.has(old.modelId)) continue;
        if (old.enabled) {
          if (!old.deprecated) {
            setModelDeprecated(providerId, old.modelId, true, null);
            emitModelDeprecated({
              providerId,
              modelId: old.modelId,
              replacedBy: null,
            });
          }
        } else {
          removed++;
        }
      }
      if (removed > 0) {
        pruneStaleModels(providerId, raw.fetchedAt);
      }

      setProviderFetchState(providerId, raw.fetchedAt, null);
      emitCatalogRefreshed({
        providerId,
        added,
        removed,
        updated,
        fetchedAt: raw.fetchedAt,
      });

      result = {
        providerId,
        models: listModelsByProvider(providerId),
        fetchedAt: raw.fetchedAt,
        upstream: raw.upstream,
        warnings: raw.warnings,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProviderFetchState(
        providerId,
        getProvider(providerId)?.lastFetchedAt ?? null,
        msg,
      );
      emitFetchError({ providerId, error: msg });
      result = {
        providerId,
        models: listModelsByProvider(providerId),
        fetchedAt: getProvider(providerId)?.lastFetchedAt ?? 0,
        upstream: "live",
        warnings: [`Catalog refresh failed: ${msg}`],
      };
    }
    return result;
  })();

  inflight.set(providerId, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(providerId);
  }
}

// ──────────────────────────────────────────────────────────────────
// Per-model: detail, enable, disable
// ──────────────────────────────────────────────────────────────────

export async function getModelWithDetail(
  providerId: ProviderId,
  modelId: string,
): Promise<RemoteModelDetail | null> {
  const cached = getModel(providerId, modelId);
  if (!cached) return null;

  const strategy = getStrategy(providerId);
  // Providers without a per-model detail endpoint just echo the cached row
  // with `enrichment: null` so the wire shape stays consistent.
  if (!strategy.fetchModelDetail) return { ...cached, enrichment: null };

  const apiKey = envKey(getProvider(providerId)?.apiKeyEnv ?? "");
  try {
    const detail = await strategy.fetchModelDetail(apiKey, modelId);
    if (!detail) return { ...cached, enrichment: null };
    const merged = mergeCapabilities(
      providerId,
      modelId,
      detail.capabilities,
    );
    const updated: RemoteModel = {
      ...cached,
      capabilities: merged.capabilities,
      capabilitySource: merged.source,
      deprecated: detail.deprecated ?? cached.deprecated,
      replacedBy: detail.replacedBy ?? cached.replacedBy,
      lastSeenAt: Date.now(),
    };
    upsertModel(updated);
    return { ...updated, enrichment: detail.enrichment ?? null };
  } catch {
    return { ...cached, enrichment: null };
  }
}

export function enableModel(
  providerId: ProviderId,
  modelId: string,
): { presetId: string; model: RemoteModel } {
  const existing = getModel(providerId, modelId);
  if (!existing) {
    throw new Error(`Unknown model: ${providerId}/${modelId}`);
  }
  const presetId = existing.presetId ?? remotePresetIdFor(providerId, modelId);
  const enabledAt = Date.now();
  setModelEnabled(providerId, modelId, true, presetId, enabledAt);
  emitModelEnabled({ providerId, modelId, presetId });
  const updated = getModel(providerId, modelId);
  if (!updated) {
    throw new Error(`Failed to read back enabled model: ${providerId}/${modelId}`);
  }
  return { presetId, model: updated };
}

export function disableModel(
  providerId: ProviderId,
  modelId: string,
): RemoteModel {
  const existing = getModel(providerId, modelId);
  if (!existing) {
    throw new Error(`Unknown model: ${providerId}/${modelId}`);
  }
  // Preserve presetId so re-enable lands on the same preset (and any
  // preset-overrides.json tunings stick).
  setModelEnabled(providerId, modelId, false, existing.presetId, null);
  emitModelDisabled({ providerId, modelId });
  const updated = getModel(providerId, modelId);
  if (!updated) {
    throw new Error(`Failed to read back disabled model: ${providerId}/${modelId}`);
  }
  return updated;
}

export function listEnabledModels(): RemoteModel[] {
  return storeListEnabledModels();
}

// ──────────────────────────────────────────────────────────────────
// Bootstrap: ensure provider rows exist
// ──────────────────────────────────────────────────────────────────

/**
 * Idempotent. Inserts a row for every entry in PROVIDER_REGISTRATIONS
 * that's not already in the database. Called by `seed.ts` at startup
 * and safe to call repeatedly.
 */
export function ensureProvidersSeeded(): void {
  // `upsertProviderStatic` inserts missing rows AND reconciles static
  // columns on existing rows without touching `last_fetched_at` /
  // `last_fetch_error`. Lets registry edits (e.g. a new docsUrl) flow to
  // already-seeded databases on the next boot.
  for (const reg of PROVIDER_REGISTRATIONS) {
    upsertProviderStatic({
      providerId: reg.providerId,
      displayName: reg.displayName,
      baseUrl: reg.baseUrl,
      catalogUrl: reg.catalogUrl,
      docsUrl: reg.docsUrl,
      apiKeyEnv: reg.apiKeyEnv,
      strategy: reg.strategy,
    });
  }
}

// Test seam — clears single-flight + fetch tokens.
export function __resetCatalogStateForTests(): void {
  inflight.clear();
  fetchToken.clear();
}
