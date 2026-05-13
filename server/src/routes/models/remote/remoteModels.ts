/**
 * `/api/remote-models/*` — dynamic remote provider catalog routes.
 *
 * Mirrors the local-models surface in `routes/models/catalog/models.ts`.
 * The 308 redirects from the legacy `/api/synthetic/api-key` path keep
 * existing frontend builds working while the UI migrates.
 *
 * Egress shapes are validated against `@bonobo/shared-schemas` Zod schemas
 * via `jsonValidated`.
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  ProviderIdSchema,
  RemoteProviderListSchema,
  RemoteCatalogResponseSchema,
  RemoteEnabledModelListSchema,
  RemoteEnableResponseSchema,
  RemoteModelSchema,
  RemoteModelDetailSchema,
} from "@bonobo/shared-schemas";
import {
  listProvidersWithKeyState,
  getProviderWithKeyState,
  listCatalog,
  refreshCatalog,
  getModelWithDetail,
  enableModel,
  disableModel,
  listEnabledModels,
} from "../../../services/remoteModels/index.js";
import { saveApiKey } from "../../../services/apiKeyStore.js";
import { jsonValidated } from "../../../lib/jsonValidated.js";
import { HttpError } from "../../../lib/errors.js";

const remoteModelsRoutes = new Hono();

// ──────────────────────────────────────────────────────────────────
// GET /api/remote-models/providers
// ──────────────────────────────────────────────────────────────────
remoteModelsRoutes.get("/remote-models/providers", (c) => {
  return jsonValidated(c, RemoteProviderListSchema, listProvidersWithKeyState());
});

// ──────────────────────────────────────────────────────────────────
// GET /api/remote-models/providers/:providerId/catalog
//   ?refresh=1 forces a live fetch (single-flight)
// ──────────────────────────────────────────────────────────────────
remoteModelsRoutes.get(
  "/remote-models/providers/:providerId/catalog",
  async (c) => {
    const providerId = ProviderIdSchema.safeParse(c.req.param("providerId"));
    if (!providerId.success) {
      throw new HttpError(404, "Unknown providerId");
    }
    const refresh = c.req.query("refresh") === "1";
    const result = refresh
      ? await refreshCatalog(providerId.data)
      : await listCatalog(providerId.data, { refresh: false });
    return jsonValidated(c, RemoteCatalogResponseSchema, result);
  },
);

// ──────────────────────────────────────────────────────────────────
// GET /api/remote-models/providers/:providerId/models/:modelId
// ──────────────────────────────────────────────────────────────────
remoteModelsRoutes.get(
  "/remote-models/providers/:providerId/models/:modelId",
  async (c) => {
    const providerId = ProviderIdSchema.safeParse(c.req.param("providerId"));
    if (!providerId.success) throw new HttpError(404, "Unknown providerId");
    const modelId = c.req.param("modelId");
    if (!modelId) throw new HttpError(400, "Missing modelId");
    const detail = await getModelWithDetail(providerId.data, modelId);
    if (!detail) throw new HttpError(404, "Unknown model");
    return jsonValidated(c, RemoteModelDetailSchema, detail);
  },
);

// ──────────────────────────────────────────────────────────────────
// POST /api/remote-models/providers/:providerId/models/:modelId/enable
// POST /api/remote-models/providers/:providerId/models/:modelId/disable
// ──────────────────────────────────────────────────────────────────
remoteModelsRoutes.post(
  "/remote-models/providers/:providerId/models/:modelId/enable",
  (c) => {
    const providerId = ProviderIdSchema.safeParse(c.req.param("providerId"));
    if (!providerId.success) throw new HttpError(404, "Unknown providerId");
    const modelId = c.req.param("modelId");
    if (!modelId) throw new HttpError(400, "Missing modelId");
    try {
      const result = enableModel(providerId.data, modelId);
      return jsonValidated(c, RemoteEnableResponseSchema, result);
    } catch (err) {
      throw new HttpError(404, err instanceof Error ? err.message : "Enable failed");
    }
  },
);

remoteModelsRoutes.post(
  "/remote-models/providers/:providerId/models/:modelId/disable",
  (c) => {
    const providerId = ProviderIdSchema.safeParse(c.req.param("providerId"));
    if (!providerId.success) throw new HttpError(404, "Unknown providerId");
    const modelId = c.req.param("modelId");
    if (!modelId) throw new HttpError(400, "Missing modelId");
    try {
      const updated = disableModel(providerId.data, modelId);
      return jsonValidated(c, RemoteModelSchema, updated);
    } catch (err) {
      throw new HttpError(404, err instanceof Error ? err.message : "Disable failed");
    }
  },
);

// ──────────────────────────────────────────────────────────────────
// GET /api/remote-models/enabled
// ──────────────────────────────────────────────────────────────────
remoteModelsRoutes.get("/remote-models/enabled", (c) => {
  return jsonValidated(c, RemoteEnabledModelListSchema, listEnabledModels());
});

// ──────────────────────────────────────────────────────────────────
// PUT /api/remote-models/providers/:providerId/api-key
//   Body: { apiKey: string }
//   Sets process.env[providerCfg.apiKeyEnv] AND persists to api-keys.json.
// ──────────────────────────────────────────────────────────────────
const ApiKeyBodySchema = z.object({ apiKey: z.string().min(1) });

remoteModelsRoutes.put(
  "/remote-models/providers/:providerId/api-key",
  async (c) => {
    const providerId = ProviderIdSchema.safeParse(c.req.param("providerId"));
    if (!providerId.success) throw new HttpError(404, "Unknown providerId");
    const provider = getProviderWithKeyState(providerId.data);
    if (!provider) throw new HttpError(404, "Provider not initialized");

    const parsed = ApiKeyBodySchema.safeParse(await c.req.json());
    if (!parsed.success) throw new HttpError(400, "Invalid body");

    const trimmed = parsed.data.apiKey.trim();
    process.env[provider.apiKeyEnv] = trimmed;
    saveApiKey(provider.apiKeyEnv, trimmed);

    // Re-read with `keySet` derived from env (now true).
    const updated = getProviderWithKeyState(providerId.data);
    if (!updated) throw new HttpError(500, "Failed to read provider after key update");
    return c.json({ ok: true, provider: updated });
  },
);

export { remoteModelsRoutes };
