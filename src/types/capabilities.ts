/**
 * Frontend mirrors of the capability + host types defined on the backend
 * under `server/src/services/{hosts,capabilities,providers}/types.ts`.
 *
 * Duplicated here (rather than imported via a shared workspace) because
 * `@bonobo/shared-schemas` only covers the modelPortal API surface today.
 * The Hosts/Capabilities settings tabs are wired against these shapes;
 * Phase F or G can consolidate into shared-schemas once the surface is
 * stable. Backend remains the source of truth — adjust here if the
 * server-side types drift.
 */

export type CapabilityId =
  | "vision"
  | "summarize"
  | "summarize.fast"
  | "embed"
  | "research"
  | "vector-store"
  | "search-index"
  | "web-fetch"
  | "video-gen"
  | "media-download";

export type AuthSpec =
  | null
  | { kind: "bearer"; token: string }
  | { kind: "bearer"; tokenEnv: string }
  | { kind: "header"; name: string; value: string }
  | { kind: "header"; name: string; valueEnv: string };

export interface LastProbe {
  at: string;
  ok: boolean;
  latencyMs: number;
  discovered?: Record<string, unknown>;
}

export interface HostService {
  providerId: string;
  port: number;
  enabled: boolean;
  auth: AuthSpec;
  lastProbe?: LastProbe;
}

export interface Host {
  id: string;
  label: string;
  hostname: string;
  createdAt: string;
  bootstrappedFromEnv?: boolean;
  services: HostService[];
}

export interface BindingRecord {
  hostId: string;
  providerId: string;
  model?: string;
}

export interface BindingDescription {
  capability: CapabilityId;
  bound: boolean;
  hostId?: string;
  hostLabel?: string;
  providerId?: string;
  model?: string;
  status: "online" | "stale" | "offline" | "circuit-open" | "unbound";
  lastProbeAt?: string;
}

/** Mirrors `services/providers/types.ts:ProbeResult`. */
export interface ProbeResult {
  ok: true;
  latencyMs: number;
  discovered?: Record<string, unknown>;
}

/** Mirrors `services/hosts/hostProbeService.ts:ServiceProbeResult`. */
export interface ServiceProbeResult {
  providerId: string;
  port: number;
  result: ProbeResult | null;
  error?: string;
  latencyMs: number;
}

/** Mirrors `services/hosts/hostHealthMonitor.ts:HostHealthTransition`. */
export interface HostHealthTransition {
  hostId: string;
  providerId: string;
  ok: boolean;
}

/** Static metadata returned by `GET /api/capabilities/registry`. */
export interface CapabilityRegistryEntry {
  id: CapabilityId;
  label: string;
  description: string;
  iconKey: string;
  optional: boolean;
}

/** Static metadata returned by `GET /api/capabilities/registry`. */
export interface ProviderRegistryEntry {
  id: string;
  label: string;
  defaultPort: number;
  iconKey?: string;
  description?: string;
  docsUrl?: string;
}

export interface CapabilityRegistry {
  capabilities: CapabilityRegistryEntry[];
  providers: ProviderRegistryEntry[];
}
