/**
 * System resource metrics collector.
 *
 * Gathers CPU, RAM, GPU, disk, network, and temperature data from:
 * - The local machine (via /proc, nvidia-smi, Bun.spawn)
 * - Melmbox (via a lazy singleton SSH connection)
 * - Any active SSH connections in the pool
 */

import { sshManager } from "./sshManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("resources");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HostMetrics {
  label: string;
  hostname?: string;
  error?: string;
  cpu?: {
    usagePercent: number;
    loadAvg1: number;
    cores: number;
    tempC?: number;
  };
  memory?: {
    usedBytes: number;
    totalBytes: number;
    usedPercent: number;
  };
  gpu?: {
    name: string;
    vramUsedMB: number;
    vramTotalMB: number;
    utilPercent: number;
    tempC: number;
  };
  disk?: {
    usedGB: number;
    totalGB: number;
    usedPercent: number;
    mountpoint: string;
  };
  network?: {
    rxBytesTotal: number;
    txBytesTotal: number;
  };
  collectedAt: number;
}

export interface SystemResourcesPayload {
  hosts: HostMetrics[];
  collectedAt: number;
}

// ---------------------------------------------------------------------------
// Shell helpers
// ---------------------------------------------------------------------------

export async function runLocal(cmd: string): Promise<string> {
  try {
    const proc = Bun.spawn(["sh", "-c", cmd], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return out.trim();
  } catch (err) {
    log.debug(`runLocal failed (${cmd.slice(0, 40)}): ${(err as Error).message}`);
    return "";
  }
}

async function runRemote(connId: string, cmd: string): Promise<string> {
  try {
    const result = await sshManager.runCommand(connId, cmd, 8000);
    return result.exitCode === 0 ? result.stdout.trim() : "";
  } catch (err) {
    log.debug(`runRemote failed (${cmd.slice(0, 40)}): ${(err as Error).message}`);
    return "";
  }
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function parseLoadAvg(raw: string): { loadAvg1: number } {
  const parts = raw.split(/\s+/);
  return { loadAvg1: parseFloat(parts[0]) || 0 };
}

function parseCpuCount(raw: string): number {
  const match = raw.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 1;
}

function parseMemory(raw: string): HostMetrics["memory"] | undefined {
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

function parseNvidiaSmi(raw: string): HostMetrics["gpu"] | undefined {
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

function parseDf(raw: string): HostMetrics["disk"] | undefined {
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

function parseNetDev(raw: string): HostMetrics["network"] | undefined {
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

function parseThermal(raw: string): number | undefined {
  const val = parseInt(raw, 10);
  if (isNaN(val)) return undefined;
  // /sys/class/thermal gives millidegrees
  return val > 1000 ? Math.round(val / 1000) : val;
}

// ---------------------------------------------------------------------------
// Collectors
// ---------------------------------------------------------------------------

type RunFn = (cmd: string) => Promise<string>;

async function collectMetrics(run: RunFn, label: string, hostname?: string): Promise<HostMetrics> {
  const [loadRaw, cpuCountRaw, memRaw, gpuRaw, dfRaw, netRaw, thermalRaw] =
    await Promise.all([
      run("cat /proc/loadavg"),
      run("nproc"),
      run("free -b"),
      run("nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>/dev/null"),
      run("df -BG /"),
      run("cat /proc/net/dev"),
      run("cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null"),
    ]);

  const { loadAvg1 } = parseLoadAvg(loadRaw);
  const cores = parseCpuCount(cpuCountRaw);

  return {
    label,
    hostname,
    cpu: {
      usagePercent: Math.min(100, Math.round((loadAvg1 / cores) * 100)),
      loadAvg1,
      cores,
      tempC: parseThermal(thermalRaw),
    },
    memory: parseMemory(memRaw),
    gpu: parseNvidiaSmi(gpuRaw),
    disk: parseDf(dfRaw),
    network: parseNetDev(netRaw),
    collectedAt: Date.now(),
  };
}

export async function collectLocal(): Promise<HostMetrics> {
  try {
    return await collectMetrics(runLocal, "local");
  } catch (err) {
    return { label: "local", error: err instanceof Error ? err.message : "Collection failed", collectedAt: Date.now() };
  }
}

async function collectRemote(connId: string, label: string, hostname?: string): Promise<HostMetrics> {
  try {
    const run: RunFn = (cmd) => runRemote(connId, cmd);
    return await collectMetrics(run, label, hostname);
  } catch (err) {
    return { label, hostname, error: err instanceof Error ? err.message : "Collection failed", collectedAt: Date.now() };
  }
}

// ---------------------------------------------------------------------------
// Melmbox singleton SSH connection
// ---------------------------------------------------------------------------

let melmboxConnId: string | null = null;

const MELMBOX_HOST = process.env.MELMBOX_HOST ?? "melmbox";

async function getMelmboxConnId(): Promise<string | null> {
  // Check if existing connection is still alive
  if (melmboxConnId) {
    const conns = sshManager.listConnections();
    const existing = conns.find((c) => c.id === melmboxConnId);
    if (existing?.state === "connected") return melmboxConnId;
    melmboxConnId = null;
  }

  // Try to connect
  try {
    melmboxConnId = await sshManager.connect({
      host: MELMBOX_HOST,
      authMethod: "agent",
    });
    return melmboxConnId;
  } catch (agentErr) {
    log.debug(`melmbox agent auth failed: ${(agentErr as Error).message}`);
    // Try key-based auth as fallback
    try {
      const keyPath = process.env.MELMBOX_SSH_KEY_PATH ?? `${process.env.HOME}/.ssh/id_rsa`;
      melmboxConnId = await sshManager.connect({
        host: MELMBOX_HOST,
        authMethod: "key",
        privateKeyPath: keyPath,
      });
      return melmboxConnId;
    } catch (keyErr) {
      log.debug(`melmbox key auth also failed: ${(keyErr as Error).message}`);
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/**
 * Disconnect the melmbox SSH singleton. Called during graceful shutdown.
 */
export function destroyResourceCollector(): void {
  if (melmboxConnId) {
    sshManager.disconnect(melmboxConnId).catch(() => {});
    melmboxConnId = null;
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function collectAllMetrics(): Promise<SystemResourcesPayload> {
  // Build list of collection promises
  const promises: Promise<HostMetrics>[] = [collectLocal()];

  // Melmbox
  const melmboxId = await getMelmboxConnId();
  if (melmboxId) {
    promises.push(collectRemote(melmboxId, "melmbox", MELMBOX_HOST));
  }

  // Active SSH connections (exclude the melmbox one to avoid duplication)
  const activeConns = sshManager.listConnections().filter(
    (c) => c.state === "connected" && c.id !== melmboxConnId,
  );
  const hostCounts = new Map<string, number>();
  for (const conn of activeConns) {
    const count = hostCounts.get(conn.host) ?? 0;
    hostCounts.set(conn.host, count + 1);
    const label = count > 0 ? `${conn.host}:${conn.port}` : conn.host;
    promises.push(collectRemote(conn.id, label, conn.hostname));
  }

  const results = await Promise.allSettled(promises);
  const hosts: HostMetrics[] = results.map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    const label = i === 0 ? "local" : i === 1 && melmboxId ? "melmbox" : `host-${i}`;
    return { label, error: r.reason?.message ?? "Unknown error", collectedAt: Date.now() };
  });

  return { hosts, collectedAt: Date.now() };
}
