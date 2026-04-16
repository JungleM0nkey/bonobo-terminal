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
