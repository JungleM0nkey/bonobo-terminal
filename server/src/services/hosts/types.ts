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
}

export interface Host {
  id: string;
  label: string;
  hostname: string;
  /** Optional SSH alias matching a `Host` block in `~/.ssh/config`. When set,
   *  consumers (e.g. ltx) spawn `ssh <sshAlias> …` instead of the raw hostname
   *  to pick up IdentityFile / StrictHostKeyChecking / port settings. */
  sshAlias?: string;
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
