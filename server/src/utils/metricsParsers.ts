/**
 * Pure parsers for system metric shell output.
 *
 * Each function transforms raw text (from /proc, nvidia-smi, free, df, ps, etc.)
 * into structured data. No side effects, no I/O — independently testable.
 */

import type { HostMetrics, ProcessInfo } from "../services/metrics/resourceCollector.js";

// ---------------------------------------------------------------------------
// CPU / Load
// ---------------------------------------------------------------------------

export function parseLoadAvg(raw: string): { loadAvg1: number } {
  const parts = raw.split(/\s+/);
  return { loadAvg1: parseFloat(parts[0]) || 0 };
}

export function parseCpuCount(raw: string): number {
  const match = raw.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 1;
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export function parseMemory(raw: string): HostMetrics["memory"] | undefined {
  // `free -b` output: second line is "Mem: total used free shared buff/cache available"
  const lines = raw.split("\n");
  const memLine = lines.find((l) => l.startsWith("Mem:"));
  if (!memLine) return undefined;
  const parts = memLine.split(/\s+/);
  const total = parseInt(parts[1], 10) || 0;
  const available = parseInt(parts[6], 10) || 0;
  if (total === 0) return undefined;
  const used = total - available;
  return {
    totalBytes: total,
    usedBytes: used,
    usedPercent: Math.round((used / total) * 100),
  };
}

// ---------------------------------------------------------------------------
// GPU (nvidia-smi)
// ---------------------------------------------------------------------------

export function parseNvidiaSmi(raw: string): HostMetrics["gpu"] | undefined {
  if (!raw) return undefined;
  // format: "name, mem_used, mem_total, gpu_util, temperature"
  const parts = raw.split(",").map((s) => s.trim());
  if (parts.length < 5) return undefined;
  return {
    name: parts[0],
    vramUsedMB: parseInt(parts[1], 10) || 0,
    vramTotalMB: parseInt(parts[2], 10) || 0,
    utilPercent: parseInt(parts[3], 10) || 0,
    tempC: parseInt(parts[4], 10) || 0,
  };
}

// ---------------------------------------------------------------------------
// Disk
// ---------------------------------------------------------------------------

export function parseDf(raw: string): HostMetrics["disk"] | undefined {
  // `df -BG /` output, second line: "dev  totalG  usedG  availG  use%  mount"
  const lines = raw.split("\n");
  if (lines.length < 2) return undefined;
  const parts = lines[1].split(/\s+/);
  if (parts.length < 6) return undefined;
  const total = parseInt(parts[1], 10) || 0;
  const used = parseInt(parts[2], 10) || 0;
  return {
    totalGB: total,
    usedGB: used,
    usedPercent: total > 0 ? Math.round((used / total) * 100) : 0,
    mountpoint: parts[5] || "/",
  };
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export function parseNetDev(raw: string): HostMetrics["network"] | undefined {
  // /proc/net/dev: skip header (first 2 lines), sum all non-lo interfaces
  const lines = raw.split("\n").slice(2);
  let rxTotal = 0;
  let txTotal = 0;
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const iface = parts[0].replace(":", "");
    if (iface === "lo") continue;
    rxTotal += parseInt(parts[1], 10) || 0;
    txTotal += parseInt(parts[9], 10) || 0;
  }
  return { rxBytesTotal: rxTotal, txBytesTotal: txTotal };
}

// ---------------------------------------------------------------------------
// Top processes (RAM + VRAM)
// ---------------------------------------------------------------------------

export function parseTopMemProcesses(raw: string): ProcessInfo[] {
  // `ps -eo comm,rss --sort=-rss --no-headers` -> "chrome 1234567\nfirefox 987654\n..."
  const results: ProcessInfo[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const rss = parseInt(parts[parts.length - 1], 10);
    if (isNaN(rss) || rss === 0) continue;
    const name = parts.slice(0, parts.length - 1).join(" ");
    results.push({ name, value: rss, unit: "KB" });
    if (results.length >= 5) break;
  }
  return results;
}

export function parseTopVramProcesses(raw: string): ProcessInfo[] {
  // Parses the process table from full `nvidia-smi` output (captures both C and G type processes).
  // Format: |  GPU  GI  CI  PID  Type  Process name  GPU Memory Usage  |
  const results: ProcessInfo[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    // Process lines start and end with |, contain MiB
    if (!trimmed.startsWith("|") || !trimmed.includes("MiB")) continue;
    // Extract: everything between the last / and the memory value
    const match = trimmed.match(/\d+\s+[CGM+]\s+(.+?)\s+(\d+)MiB/);
    if (!match) continue;
    const mem = parseInt(match[2], 10);
    if (isNaN(mem) || mem === 0) continue;
    const fullName = match[1].trim();
    const name = fullName.includes("/") ? fullName.split("/").pop()! : fullName;
    results.push({ name, value: mem, unit: "MiB" });
  }
  results.sort((a, b) => b.value - a.value);
  return results.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Thermal
// ---------------------------------------------------------------------------

export function parseThermal(raw: string): number | undefined {
  const val = parseInt(raw, 10);
  if (isNaN(val)) return undefined;
  // /sys/class/thermal gives millidegrees
  return val > 1000 ? Math.round(val / 1000) : val;
}
