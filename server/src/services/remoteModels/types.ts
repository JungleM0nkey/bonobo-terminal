/**
 * Server-side types for the remoteModels package.
 *
 * Wire contracts come from `@bonobo/shared-schemas`. This file is for
 * server-internal types that don't cross the network — strategy results,
 * raw provider response envelopes, capability override JSON, etc.
 */

import type {
  ProviderId,
  RemoteModel,
  RemoteModelCapabilities,
  ProviderQuota,
} from "@bonobo/shared-schemas";

export type {
  ProviderId,
  RemoteModel,
  RemoteModelCapabilities,
  ProviderQuota,
};

/**
 * Result of a single catalog fetch. `models` are normalized but not yet
 * persisted; the caller (catalog façade) reconciles them with SQLite.
 */
export interface CatalogResult {
  models: RemoteModel[];
  fetchedAt: number;
  upstream: "live" | "static-fallback";
  warnings: string[];
}

/** Shape of `server/data/remote-capability-overrides.json`. */
export type CapabilityOverrides = Record<
  ProviderId,
  Record<string, Partial<RemoteModelCapabilities>>
>;

/** Result of probing a provider's connectivity given an API key. */
export interface ProbeResult {
  ok: boolean;
  reason?: string;
  quota?: ProviderQuota;
}
