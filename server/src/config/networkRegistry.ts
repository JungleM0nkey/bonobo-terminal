import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = join(__dirname, "../../data/network-hosts.json");

export interface NetworkService {
  name: string;
  port: number;
  /** "http" | "mcp-streamable-http" — defaults to "http" */
  protocol?: string;
  /** Path for HTTP health check, e.g. "/health" */
  healthPath?: string;
  /** Path to OpenAPI/Swagger spec (enables ocli profile suggestions). */
  apiSpecPath?: string;
  /** Human-readable API type label, e.g. "Gitea REST API". */
  apiLabel?: string;
}

export interface NetworkHost {
  id: string;
  label: string;
  hostname: string;
  role: string;
  os?: string;
  hardware?: string;
  services: NetworkService[];
}

let data: { hosts: NetworkHost[] };
try {
  data = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
} catch (err) {
  throw new Error(`Failed to load network hosts from ${DATA_PATH}: ${err}`);
}
export const NETWORK_HOSTS: NetworkHost[] = data.hosts;

// ---------------------------------------------------------------------------
// Convenience host constants — single source of truth for fallback IPs
// ---------------------------------------------------------------------------

/** melmbox hostname from registry (inference server) */
export const MELMBOX_HOST = NETWORK_HOSTS.find(h => h.id === "melmbox")?.hostname ?? "192.168.30.50";
/** raidbox hostname from registry (network appliance) */
export const RAIDBOX_HOST = NETWORK_HOSTS.find(h => h.id === "raidbox")?.hostname ?? "192.168.20.2";

// ---------------------------------------------------------------------------
// Lazy host-store resolvers — Phase F
// ---------------------------------------------------------------------------
//
// Static import of `getCapabilitiesRuntime` is safe today: no module in the
// initCapabilities() dependency tree imports networkRegistry. If that ever
// changes, ESM cycle semantics still preserve correctness — the runtime is
// only looked up at call time, never at module load.
//
// On every call the resolver tries hostStore.get(id)?.hostname; on any throw
// (runtime not initialized, host not present) it falls back to the registry
// constant. This lets capability bindings flip live URLs through helpers like
// the MCP server defaults, while keeping the call site infallible.

import { getCapabilitiesRuntime } from "../bootstrap/initCapabilities.js";

function resolveHostnameFromStore(id: string, fallback: string): string {
  try {
    const runtime = getCapabilitiesRuntime();
    const host = runtime.hosts.get(id);
    return host?.hostname ?? fallback;
  } catch {
    return fallback;
  }
}

/** Resolve melmbox hostname via capabilities runtime; falls back to registry constant. */
export function resolveMelmboxHostname(): string {
  return resolveHostnameFromStore("melmbox", MELMBOX_HOST);
}

/** Resolve raidbox hostname via capabilities runtime; falls back to registry constant. */
export function resolveRaidboxHostname(): string {
  return resolveHostnameFromStore("raidbox", RAIDBOX_HOST);
}
