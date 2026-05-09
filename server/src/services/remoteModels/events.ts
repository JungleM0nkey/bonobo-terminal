/**
 * Singleton EventEmitter for remote-models lifecycle events.
 *
 * Mirrors `services/modelPortal/events.ts`. The `/api/models/events` SSE
 * stream relays both modelPortalEvents and these emissions through a
 * single channel — see `routes/system/system.ts` (or wherever the SSE
 * sink lives) for the relay wiring.
 *
 * Event surface:
 *   remote.catalog-refreshed { providerId, added, removed, updated }
 *   remote.model-deprecated  { providerId, modelId, replacedBy?: string|null }
 *   remote.fetch-error       { providerId, error }   (transient — auth errors are silent)
 *   remote.model-enabled     { providerId, modelId, presetId }
 *   remote.model-disabled    { providerId, modelId }
 */

import { EventEmitter } from "node:events";
import type { ProviderId } from "@bonobo/shared-schemas";

export interface CatalogRefreshedPayload {
  providerId: ProviderId;
  added: number;
  removed: number;
  updated: number;
  fetchedAt: number;
}

export interface ModelDeprecatedPayload {
  providerId: ProviderId;
  modelId: string;
  replacedBy: string | null;
}

export interface FetchErrorPayload {
  providerId: ProviderId;
  error: string;
}

export interface ModelEnabledPayload {
  providerId: ProviderId;
  modelId: string;
  presetId: string;
}

export interface ModelDisabledPayload {
  providerId: ProviderId;
  modelId: string;
}

export const remoteModelsEvents = new EventEmitter();
remoteModelsEvents.setMaxListeners(50);

/** Helper to emit + log shape errors during development. */
export function emitCatalogRefreshed(p: CatalogRefreshedPayload): void {
  remoteModelsEvents.emit("remote.catalog-refreshed", p);
}
export function emitModelDeprecated(p: ModelDeprecatedPayload): void {
  remoteModelsEvents.emit("remote.model-deprecated", p);
}
export function emitFetchError(p: FetchErrorPayload): void {
  remoteModelsEvents.emit("remote.fetch-error", p);
}
export function emitModelEnabled(p: ModelEnabledPayload): void {
  remoteModelsEvents.emit("remote.model-enabled", p);
}
export function emitModelDisabled(p: ModelDisabledPayload): void {
  remoteModelsEvents.emit("remote.model-disabled", p);
}
