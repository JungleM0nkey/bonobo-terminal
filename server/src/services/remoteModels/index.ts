/**
 * Remote-models package — public surface.
 *
 * Mirrors `services/modelPortal/index.ts`. Outside callers MUST import from
 * `services/remoteModels/index.ts` (or its `.js` sibling); deep imports
 * into `strategies/`, `catalog.ts`, etc. are reserved for tests and
 * intra-package code.
 *
 * Phase 0 ships the contracts + scaffolding only. Phases 1-2 fill in
 * strategies, catalog façade, and routes per
 * `docs/roadmaps/remote-models-dynamic-fetch.md`.
 */

// Types (re-exported from shared-schemas for ergonomic imports)
export type {
  ProviderId,
  RemoteProvider,
  RemoteModel,
  RemoteModelCapabilities,
  RemoteModelPricing,
  CatalogStrategy,
  CapabilitySource,
  Tier,
  ProviderQuota,
  RemoteCatalogResponse,
} from "@bonobo/shared-schemas";

// Server-internal types
export type { CatalogResult, ProbeResult, CapabilityOverrides } from "./types.js";

// Strategy interface (concrete strategies are not exported individually —
// callers go through the catalog façade).
export type { ProviderCatalogStrategy } from "./strategies/strategy.js";

// Catalog façade — public surface for routes + chat resolution.
export {
  listProvidersWithKeyState,
  getProviderWithKeyState,
  listCatalog,
  refreshCatalog,
  getModelWithDetail,
  enableModel,
  disableModel,
  listEnabledModels,
  ensureProvidersSeeded,
} from "./catalog.js";

// Bridge into the existing chat-resolution path.
export { getEnabledRemotePresets } from "./presetBridge.js";

// Stable preset-id minter — exposed for tests + migration code.
export { remotePresetIdFor } from "./presetIds.js";

// Startup seed (idempotent — safe to call repeatedly).
export { seedCuratedRemoteModels } from "./seed.js";

// Singleton EventEmitter for SSE relay.
export { remoteModelsEvents } from "./events.js";
