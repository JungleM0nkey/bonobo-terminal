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
  tools: Array<{ name: string; description?: string }>;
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
