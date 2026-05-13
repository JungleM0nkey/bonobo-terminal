import type { CapabilityId, ProviderOffer, BindingRecord } from "../capabilities/types.js";

/** Auth descriptor stored per-service in hosts.json. */
export type AuthSpec =
  | null
  | { kind: "bearer"; token: string }
  | { kind: "bearer"; tokenEnv: string }
  | { kind: "header"; name: string; value: string }
  | { kind: "header"; name: string; valueEnv: string };

/** Runtime handle passed to provider methods. Tokens resolve lazily on
 *  `getHeaders()` so env-var rotation takes effect without restart. */
export interface ServiceHandle {
  hostId: string;
  hostname: string;
  port: number;
  auth: AuthSpec;
  baseUrl: string;
  getHeaders(): Record<string, string>;
}

export interface ProbeResult {
  ok: true;
  latencyMs: number;
  discovered?: Record<string, unknown>;
}

export interface ResourceDescriptor {
  /** Identifier passed to the provider client (e.g. model name). */
  id: string;
  /** Optional human-readable label. */
  label?: string;
  /** Optional size hint in bytes for the UI. */
  sizeBytes?: number;
  /** Free-form metadata the picker may surface. */
  meta?: Record<string, unknown>;
}

/** Discriminated client union. Call sites MUST pass `C` as a string literal
 *  for TS to narrow to the concrete client type. Concrete client interfaces
 *  live in `services/capabilities/contracts.ts` (added in Phase B). For
 *  Phase A this is just `unknown` so the resolver can be built without
 *  committing to client shapes. */
export type CapabilityClient<_C extends CapabilityId> = unknown;

export interface CapabilityProvider {
  readonly id: string;
  readonly label: string;
  readonly defaultPort: number;
  readonly offers: ProviderOffer[];
  readonly meta: { docsUrl?: string; iconKey?: string };
  probe(host: ServiceHandle, signal: AbortSignal): Promise<ProbeResult | null>;
  listResources(host: ServiceHandle, capability: CapabilityId): Promise<ResourceDescriptor[]>;
  client<C extends CapabilityId>(host: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C>;
}
