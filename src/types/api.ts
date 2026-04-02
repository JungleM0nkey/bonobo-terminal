/**
 * Shared API response types — extracted from inline definitions in components.
 */

// ---------------------------------------------------------------------------
// ResourcesOverlay types (mirrors backend SystemResourcesPayload)
// ---------------------------------------------------------------------------

export interface ProcessInfo {
  name: string;
  value: number;
  unit: "KB" | "MiB";
}

export interface CpuInfo {
  usagePercent: number;
  loadAvg1: number;
  cores: number;
  tempC?: number;
}

export interface MemoryInfo {
  usedBytes: number;
  totalBytes: number;
  usedPercent: number;
  topProcesses?: ProcessInfo[];
}

export interface GpuInfo {
  name: string;
  vramUsedMB: number;
  vramTotalMB: number;
  utilPercent: number;
  tempC: number;
  topProcesses?: ProcessInfo[];
}

export interface DiskInfo {
  usedGB: number;
  totalGB: number;
  usedPercent: number;
}

export interface NetworkInfo {
  rxBytesTotal: number;
  txBytesTotal: number;
}

export interface HostMetrics {
  label: string;
  hostname?: string;
  error?: string;
  cpu?: CpuInfo;
  memory?: MemoryInfo;
  gpu?: GpuInfo;
  disk?: DiskInfo;
  network?: NetworkInfo;
  collectedAt: number;
}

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
