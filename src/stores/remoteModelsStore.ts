import { create } from "zustand";
import type { ZodTypeAny, infer as zInfer } from "zod";
import {
  RemoteCatalogResponseSchema,
  RemoteEnableResponseSchema,
  RemoteEnabledModelListSchema,
  RemoteModelDetailSchema,
  RemoteModelSchema,
  RemoteProviderListSchema,
  RemoteProviderSchema,
  type ProviderId,
  type RemoteModel,
  type RemoteModelDetail,
  type RemoteProvider,
} from "@bonobo/shared-schemas";
import { z } from "zod";
import { apiFetch } from "../services/api.js";
import { useUIStore } from "./uiStore.js";

// ---------------------------------------------------------------------------
// Local validator. `apiFetch` is the canonical HTTP wrapper, but it doesn't
// validate response bodies. The pattern in `modelsStore.ts` delegates to
// `withHint` over in `modelPortalApi.ts` — that helper is bound to the
// portal-specific `X-Portal-Needs-Token` header and `PortalError` taxonomy,
// neither of which apply to `/api/remote-models/*`. So we mirror the same
// `event: "schema-drift"` console.warn shape here (also used by
// `fetchJsonValidated` in api.ts) and surface drift via per-provider error
// strings on the store.
// ---------------------------------------------------------------------------
async function fetchValidated<S extends ZodTypeAny>(
  url: string,
  schema: S,
  init?: RequestInit,
): Promise<zInfer<S>> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `HTTP ${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
    );
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (body === null) {
    throw new Error(`Empty or non-JSON body from ${url}`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    console.warn({
      event: "schema-drift",
      endpoint: url,
      direction: "consume",
      issues: parsed.error.issues.slice(0, 3),
    });
    throw new Error(`Schema drift on ${url}`);
  }
  return parsed.data;
}

const SetApiKeyResponseSchema = z.object({
  ok: z.literal(true),
  provider: RemoteProviderSchema,
});

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RemoteCatalogEntry = {
  models: RemoteModel[];
  fetchedAt: number;
  warnings: string[];
};

type ProviderFlagMap = Record<ProviderId, boolean>;
type ProviderErrorMap = Record<ProviderId, string | null>;
type ProviderCatalogMap = Record<ProviderId, RemoteCatalogEntry | undefined>;

const PROVIDER_IDS: readonly ProviderId[] = ["synthetic", "deepinfra", "minimax"];

function emptyFlagMap(): ProviderFlagMap {
  return PROVIDER_IDS.reduce((acc, id) => {
    acc[id] = false;
    return acc;
  }, {} as ProviderFlagMap);
}

function emptyErrorMap(): ProviderErrorMap {
  return PROVIDER_IDS.reduce((acc, id) => {
    acc[id] = null;
    return acc;
  }, {} as ProviderErrorMap);
}

function emptyCatalogMap(): ProviderCatalogMap {
  return PROVIDER_IDS.reduce((acc, id) => {
    acc[id] = undefined;
    return acc;
  }, {} as ProviderCatalogMap);
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * Identifies a model whose detail window is currently open. `null` when no
 * window is open; `FloatingWindowsHost` reads this to decide whether to
 * mount `<RemoteModelDetailWindow>`.
 */
export type RemoteModelDetailKey = {
  providerId: ProviderId;
  modelId: string;
};

export interface RemoteModelsState {
  providers: RemoteProvider[];
  catalogs: ProviderCatalogMap;
  enabled: RemoteModel[];
  refreshingByProvider: ProviderFlagMap;
  errorByProvider: ProviderErrorMap;
  /**
   * Loading flag for the providers list itself (not per-provider). Catalog
   * fetches use `refreshingByProvider`.
   */
  providersLoading: boolean;
  enabledLoading: boolean;

  /** Set non-null when the model-info floating window should be open. */
  detailRemoteKey: RemoteModelDetailKey | null;

  loadProviders: () => Promise<void>;
  loadCatalog: (
    providerId: ProviderId,
    opts?: { refresh?: boolean },
  ) => Promise<void>;
  loadEnabled: () => Promise<void>;
  enableModel: (providerId: ProviderId, modelId: string) => Promise<void>;
  disableModel: (providerId: ProviderId, modelId: string) => Promise<void>;
  setApiKey: (providerId: ProviderId, apiKey: string) => Promise<void>;
  /**
   * Optimistically mark a remote model as deprecated in both `enabled` and
   * any cached catalog entries. Used by the chat error path when the
   * provider returns "unknown model"/404 mid-stream — the next SSE catalog
   * refresh will overwrite this with the authoritative `replacedBy` field.
   */
  markDeprecated: (providerId: ProviderId, modelId: string) => void;
  /** Open the info window for a specific model. */
  openModelDetail: (providerId: ProviderId, modelId: string) => void;
  /** Close the info window. */
  closeModelDetail: () => void;
  /**
   * One-shot fetch of enriched per-model detail. Hits
   * `GET /api/remote-models/providers/:p/models/:m`. Does not mutate store
   * state — the caller (typically `<RemoteModelDetailWindow>`) owns the
   * resulting `RemoteModelDetail` in local component state.
   */
  fetchModelDetail: (
    providerId: ProviderId,
    modelId: string,
  ) => Promise<RemoteModelDetail>;
}

// ---------------------------------------------------------------------------
// TODO(remote-models phase 4B): subscribe to `/api/models/events` SSE for
// `remote.*` events (catalog refresh, key updates, enable/disable from other
// tabs) and patch state in place. The listener should be wired in a separate
// hook that calls into `set()` here, mirroring the pattern used for
// downloads. For now the UI must call `loadProviders` / `loadCatalog` /
// `loadEnabled` after mutations — the store already does this on its own
// optimistic paths.
// ---------------------------------------------------------------------------

export const useRemoteModelsStore = create<RemoteModelsState>()((set, get) => ({
  providers: [],
  catalogs: emptyCatalogMap(),
  enabled: [],
  refreshingByProvider: emptyFlagMap(),
  errorByProvider: emptyErrorMap(),
  providersLoading: false,
  enabledLoading: false,
  detailRemoteKey: null,

  // -------------------------------------------------------------------------
  loadProviders: async () => {
    set({ providersLoading: true });
    try {
      const data = await fetchValidated(
        "/api/remote-models/providers",
        RemoteProviderListSchema,
      );
      set({ providers: data });
    } catch (err) {
      console.error("[remoteModelsStore] loadProviders error:", err);
    } finally {
      set({ providersLoading: false });
    }
  },

  // -------------------------------------------------------------------------
  loadCatalog: async (providerId, opts) => {
    set((s) => ({
      refreshingByProvider: { ...s.refreshingByProvider, [providerId]: true },
      errorByProvider: { ...s.errorByProvider, [providerId]: null },
    }));
    try {
      const qs = opts?.refresh ? "?refresh=1" : "";
      const data = await fetchValidated(
        `/api/remote-models/providers/${encodeURIComponent(providerId)}/catalog${qs}`,
        RemoteCatalogResponseSchema,
      );
      set((s) => ({
        catalogs: {
          ...s.catalogs,
          [providerId]: {
            models: data.models,
            fetchedAt: data.fetchedAt,
            warnings: data.warnings,
          },
        },
      }));
    } catch (err) {
      console.error("[remoteModelsStore] loadCatalog error:", err);
      set((s) => ({
        errorByProvider: {
          ...s.errorByProvider,
          [providerId]: errorMessage(err),
        },
      }));
    } finally {
      set((s) => ({
        refreshingByProvider: {
          ...s.refreshingByProvider,
          [providerId]: false,
        },
      }));
    }
  },

  // -------------------------------------------------------------------------
  loadEnabled: async () => {
    set({ enabledLoading: true });
    try {
      const data = await fetchValidated(
        "/api/remote-models/enabled",
        RemoteEnabledModelListSchema,
      );
      set({ enabled: data });
    } catch (err) {
      console.error("[remoteModelsStore] loadEnabled error:", err);
    } finally {
      set({ enabledLoading: false });
    }
  },

  // -------------------------------------------------------------------------
  enableModel: async (providerId, modelId) => {
    set((s) => ({
      errorByProvider: { ...s.errorByProvider, [providerId]: null },
    }));
    try {
      const data = await fetchValidated(
        `/api/remote-models/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}/enable`,
        RemoteEnableResponseSchema,
        { method: "POST" },
      );
      const updated = data.model;
      set((s) => {
        // Patch the catalog entry (if loaded) so the picker reflects the new
        // `enabled` flag without a round-trip.
        const existingCatalog = s.catalogs[providerId];
        const nextCatalog: RemoteCatalogEntry | undefined = existingCatalog
          ? {
              ...existingCatalog,
              models: existingCatalog.models.map((m) =>
                m.providerId === providerId && m.modelId === modelId ? updated : m,
              ),
            }
          : existingCatalog;

        const enabledIdx = s.enabled.findIndex(
          (m) => m.providerId === providerId && m.modelId === modelId,
        );
        const nextEnabled =
          enabledIdx >= 0
            ? s.enabled.map((m, i) => (i === enabledIdx ? updated : m))
            : [...s.enabled, updated];

        return {
          catalogs: { ...s.catalogs, [providerId]: nextCatalog },
          enabled: nextEnabled,
        };
      });
      // Toggling enabled state mutates the set returned by
      // /api/llama/presets (via getEnabledRemotePresets). Bump the signal so
      // useModelsStore.localPresets — read by ChatInput's ModelPicker —
      // refetches and the new preset becomes selectable without a reload.
      useUIStore.getState().signalPresetChanged();
    } catch (err) {
      console.error("[remoteModelsStore] enableModel error:", err);
      set((s) => ({
        errorByProvider: {
          ...s.errorByProvider,
          [providerId]: errorMessage(err),
        },
      }));
    }
  },

  // -------------------------------------------------------------------------
  disableModel: async (providerId, modelId) => {
    set((s) => ({
      errorByProvider: { ...s.errorByProvider, [providerId]: null },
    }));
    try {
      const updated = await fetchValidated(
        `/api/remote-models/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}/disable`,
        RemoteModelSchema,
        { method: "POST" },
      );
      set((s) => {
        const existingCatalog = s.catalogs[providerId];
        const nextCatalog: RemoteCatalogEntry | undefined = existingCatalog
          ? {
              ...existingCatalog,
              models: existingCatalog.models.map((m) =>
                m.providerId === providerId && m.modelId === modelId ? updated : m,
              ),
            }
          : existingCatalog;

        return {
          catalogs: { ...s.catalogs, [providerId]: nextCatalog },
          enabled: s.enabled.filter(
            (m) => !(m.providerId === providerId && m.modelId === modelId),
          ),
        };
      });
      // Mirrors enableModel: disabling a remote model removes it from the
      // /api/llama/presets surface, so refresh the picker's preset list.
      useUIStore.getState().signalPresetChanged();
    } catch (err) {
      console.error("[remoteModelsStore] disableModel error:", err);
      set((s) => ({
        errorByProvider: {
          ...s.errorByProvider,
          [providerId]: errorMessage(err),
        },
      }));
    }
  },

  // -------------------------------------------------------------------------
  setApiKey: async (providerId, apiKey) => {
    set((s) => ({
      errorByProvider: { ...s.errorByProvider, [providerId]: null },
    }));
    try {
      const data = await fetchValidated(
        `/api/remote-models/providers/${encodeURIComponent(providerId)}/api-key`,
        SetApiKeyResponseSchema,
        {
          method: "PUT",
          body: JSON.stringify({ apiKey }),
        },
      );
      // Replace the provider in-place so `keySet`, `lastFetchError`, etc. all
      // refresh from the server's authoritative copy. Refresh the full list
      // too in case the server mutated other fields as a side-effect (e.g.
      // clearing a stale `lastFetchError`).
      set((s) => ({
        providers: s.providers.some((p) => p.providerId === providerId)
          ? s.providers.map((p) =>
              p.providerId === providerId ? data.provider : p,
            )
          : [...s.providers, data.provider],
      }));
      void get().loadProviders();
    } catch (err) {
      console.error("[remoteModelsStore] setApiKey error:", err);
      set((s) => ({
        errorByProvider: {
          ...s.errorByProvider,
          [providerId]: errorMessage(err),
        },
      }));
    }
  },

  // -------------------------------------------------------------------------
  markDeprecated: (providerId, modelId) => {
    set((s) => {
      const matches = (m: RemoteModel) =>
        m.providerId === providerId && m.modelId === modelId;
      const patch = (m: RemoteModel): RemoteModel =>
        m.deprecated ? m : { ...m, deprecated: true };
      const enabledHit = s.enabled.some(matches);
      const existingCatalog = s.catalogs[providerId];
      const catalogHit = existingCatalog?.models.some(matches) ?? false;
      if (!enabledHit && !catalogHit) return s;
      return {
        enabled: enabledHit
          ? s.enabled.map((m) => (matches(m) ? patch(m) : m))
          : s.enabled,
        catalogs: catalogHit && existingCatalog
          ? {
              ...s.catalogs,
              [providerId]: {
                ...existingCatalog,
                models: existingCatalog.models.map((m) =>
                  matches(m) ? patch(m) : m,
                ),
              },
            }
          : s.catalogs,
      };
    });
  },

  // -------------------------------------------------------------------------
  openModelDetail: (providerId, modelId) => {
    set({ detailRemoteKey: { providerId, modelId } });
  },

  closeModelDetail: () => {
    set({ detailRemoteKey: null });
  },

  fetchModelDetail: async (providerId, modelId) => {
    return fetchValidated(
      `/api/remote-models/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}`,
      RemoteModelDetailSchema,
    );
  },
}));
