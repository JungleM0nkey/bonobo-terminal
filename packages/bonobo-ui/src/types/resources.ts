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

export interface ResourceStats {
  usedMB: number;
  totalMB: number;
  ramUsedMB: number | null;
  ramTotalMB: number | null;
  modelVramMB: number | null;
  modelRamMB: number | null;
}
