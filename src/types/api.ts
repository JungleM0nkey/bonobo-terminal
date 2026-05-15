/**
 * Shared API response types — extracted from inline definitions in components.
 */

// ---------------------------------------------------------------------------
// ResourcesOverlay types (now in @bonobo/ui)
// ---------------------------------------------------------------------------

export type { ProcessInfo, CpuInfo, MemoryInfo, GpuInfo, DiskInfo, NetworkInfo, HostMetrics } from "@bonobo/ui";

// ---------------------------------------------------------------------------
// ExternalSourceSettings types
// ---------------------------------------------------------------------------

export interface McpServerInfo {
  name: string;
  connected: boolean;
  /** Effective trustAnnotations value (config override OR transport default).
   *  undefined when no override is set and transport default has not been
   *  resolved yet — render as indeterminate in the UI. */
  trustAnnotations?: boolean;
  transport?: McpTransportType;
  url?: string;
  tools: Array<{
    name: string;
    description?: string;
    /** false when the user has explicitly disabled this tool via
     *  `PUT /api/mcp/tools-state`. Defaults to true. */
    enabled: boolean;
  }>;
}

export type McpTransportType = "sse" | "stdio" | "streamable-http";

export interface McpServerConfigEntry {
  name: string;
  transport: McpTransportType;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  enabled: boolean;
  autoReconnect: boolean;
  maxReconnectAttempts: number;
  trustAnnotations?: boolean;
  connected: boolean;
  _source: "builtin" | "base" | "override";
  _readonly: boolean;
}

export interface OcliProfile {
  name: string;
  apiBaseUrl: string;
  specUrl?: string;
  authType?: "bearer" | "basic";
}

export interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

export interface CliToolLayerStatus {
  ocli: { installed: boolean; profiles: OcliProfile[] };
  mcp2cli: { installed: boolean; sources: Mcp2cliSource[] };
}
