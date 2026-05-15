import type { AuthSpec } from "../providers/types.js";
export type { AuthSpec };
import type { BindingRecord, CapabilityId } from "../capabilities/types.js";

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
  /** Diagnostic / display metadata migrated from legacy network-hosts.json
   *  topology. None of these participate in capability resolution —
   *  consumers like systemInfo and generateNetworkDiagram read them so they
   *  can render rich topology summaries without a parallel registry. */
  displayName?: string;
  /** Path used by HTTP health probes (e.g. "/health", "/api/tags"). */
  healthPath?: string;
  /** Path to OpenAPI / Swagger spec (enables ocli profile suggestions). */
  apiSpecPath?: string;
  /** Human-readable API type label (e.g. "Gitea REST API"). */
  apiLabel?: string;
  /** Wire protocol identifier (e.g. "mcp-streamable-http"). Defaults to "http"
   *  when absent. */
  protocol?: string;
}

export interface Host {
  id: string;
  label: string;
  hostname: string;
  /** Optional SSH alias matching a `Host` block in `~/.ssh/config`. When set,
   *  consumers (e.g. ltx) spawn `ssh <sshAlias> …` instead of the raw hostname
   *  to pick up IdentityFile / StrictHostKeyChecking / port settings. */
  sshAlias?: string;
  /** Diagnostic metadata for topology displays. None of these participate in
   *  capability resolution — they are pure documentation surfaces. */
  role?: string;
  os?: string;
  hardware?: string;
  createdAt: string;
  bootstrappedFromEnv?: boolean;
  services: HostService[];
}

export interface HostsFile {
  $schema?: string;
  version: number;
  hosts: Host[];
}

export interface BindingsFile {
  $schema?: string;
  version: number;
  bindings: Partial<Record<CapabilityId, BindingRecord>>;
}

export interface BindingHistoryEvent {
  at: string;
  capability: CapabilityId;
  from: BindingRecord | null;
  to: BindingRecord | null;
}

export interface BindingHistoryFile {
  $schema?: string;
  version: number;
  events: BindingHistoryEvent[];
}
