/**
 * System resource metrics collector.
 *
 * Gathers CPU, RAM, GPU, disk, network, and temperature data from:
 * - The local machine (via /proc, nvidia-smi, Bun.spawn)
 * - Melmbox (via a lazy singleton SSH connection)
 * - Any active SSH connections in the pool
 */

import os from "node:os";
import { sshManager } from "../ssh/sshManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { trackedTask } from "../../utils/trackedTask.js";
import { createLogger } from "../../utils/logger.js";
import {
  parseLoadAvg,
  parseCpuCount,
  parseMemory,
  parseNvidiaSmi,
  parseDf,
  parseNetDev,
  parseTopMemProcesses,
  parseTopVramProcesses,
  parseThermal,
} from "../../utils/metricsParsers.js";

const log = createLogger("resources");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProcessInfo {
  name: string;
  value: number;   // KB for RAM, MiB for VRAM
  unit: "KB" | "MiB";
}

export interface HostMetrics {
  label: string;
  hostname?: string;
  ip?: string;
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
    topProcesses?: ProcessInfo[];
  };
  gpu?: {
    name: string;
    vramUsedMB: number;
    vramTotalMB: number;
    utilPercent: number;
    tempC: number;
    topProcesses?: ProcessInfo[];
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
    log.debug(`runLocal failed (${cmd.slice(0, 40)}): ${getErrorMessage(err)}`);
    return "";
  }
}

async function runRemote(connId: string, cmd: string): Promise<string> {
  try {
    const result = await sshManager.runCommand(connId, cmd, 8000);
    return result.exitCode === 0 ? result.stdout.trim() : "";
  } catch (err) {
    log.debug(`runRemote failed (${cmd.slice(0, 40)}): ${getErrorMessage(err)}`);
    return "";
  }
}

// ---------------------------------------------------------------------------
// IP resolution
// ---------------------------------------------------------------------------

/** Pick the most useful IPv4 from a list: skip loopback, docker/k8s bridges,
 *  and link-local. Returns undefined if none match. */
function pickBestIp(addrs: readonly string[]): string | undefined {
  for (const raw of addrs) {
    const addr = raw.trim();
    if (!addr || !/^\d+\.\d+\.\d+\.\d+$/.test(addr)) continue;
    if (addr.startsWith("127.")) continue;
    if (addr.startsWith("169.254.")) continue;
    // Common container bridge ranges (docker, k8s pod nets).
    if (addr.startsWith("172.17.") || addr.startsWith("172.18.") ||
        addr.startsWith("172.19.") || addr.startsWith("172.20.")) continue;
    return addr;
  }
  return undefined;
}

/** Local IPv4 via os.networkInterfaces (no shell, no async). */
function getLocalIp(): string | undefined {
  const ifaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === "IPv4" && !info.internal) candidates.push(info.address);
    }
  }
  return pickBestIp(candidates);
}

/** Remote IPv4 via `hostname -I` over the existing RunFn. */
async function getRemoteIp(run: RunFn): Promise<string | undefined> {
  const raw = await run("hostname -I 2>/dev/null");
  if (!raw) return undefined;
  return pickBestIp(raw.split(/\s+/));
}

// ---------------------------------------------------------------------------
// Collectors
// ---------------------------------------------------------------------------

type RunFn = (cmd: string) => Promise<string>;

async function collectMetrics(run: RunFn, label: string, hostname?: string, ip?: string): Promise<HostMetrics> {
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
    ip,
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

/** Enrich metrics with top-5 process data for RAM and VRAM. */
async function enrichWithProcesses(metrics: HostMetrics, run: RunFn): Promise<void> {
  const [topMemRaw, topVramRaw] = await Promise.all([
    run("ps -eo comm,rss --sort=-rss --no-headers | head -5"),
    run("nvidia-smi 2>/dev/null"),
  ]);

  if (metrics.memory) {
    const procs = parseTopMemProcesses(topMemRaw);
    if (procs.length > 0) metrics.memory.topProcesses = procs;
  }
  if (metrics.gpu) {
    const procs = parseTopVramProcesses(topVramRaw);
    if (procs.length > 0) metrics.gpu.topProcesses = procs;
  }
}

export async function collectLocal(): Promise<HostMetrics> {
  const hostname = os.hostname();
  const ip = getLocalIp();
  try {
    const metrics = await collectMetrics(runLocal, "local", hostname, ip);
    await enrichWithProcesses(metrics, runLocal);
    return metrics;
  } catch (err) {
    return { label: "local", hostname, ip, error: getErrorMessage(err), collectedAt: Date.now() };
  }
}

async function collectRemote(connId: string, label: string, hostname?: string): Promise<HostMetrics> {
  const run: RunFn = (cmd) => runRemote(connId, cmd);
  const ip = await getRemoteIp(run);
  try {
    const metrics = await collectMetrics(run, label, hostname, ip);
    await enrichWithProcesses(metrics, run);
    return metrics;
  } catch (err) {
    return { label, hostname, ip, error: getErrorMessage(err), collectedAt: Date.now() };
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
    log.debug(`melmbox agent auth failed: ${getErrorMessage(agentErr)}`);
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
      log.debug(`melmbox key auth also failed: ${getErrorMessage(keyErr)}`);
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
    trackedTask(sshManager.disconnect(melmboxConnId), "melmbox:disconnect");
    melmboxConnId = null;
  }
}

// ---------------------------------------------------------------------------
// Lightweight VRAM query (used by /system/vram route)
// ---------------------------------------------------------------------------

export async function getVramUsage(): Promise<{ usedMB: number | null; totalMB: number | null }> {
  try {
    const raw = await runLocal(
      "nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits",
    );
    const parts = raw.split(",").map((s) => parseInt(s.trim(), 10));
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return { usedMB: parts[0], totalMB: parts[1] };
    }
    return { usedMB: null, totalMB: null };
  } catch {
    return { usedMB: null, totalMB: null };
  }
}

/** Per-process VRAM (nvidia-smi) and RAM (/proc/pid/status VmRSS) in MiB. */
export async function getProcessMemory(pid: number): Promise<{
  vramMB: number | null;
  ramMB: number | null;
}> {
  const [vramRaw, statusRaw] = await Promise.all([
    runLocal(
      `nvidia-smi --query-compute-apps=pid,used_memory --format=csv,noheader,nounits`,
    ),
    runLocal(`cat /proc/${pid}/status 2>/dev/null`),
  ]);

  // Parse VRAM — find the row matching our PID
  let vramMB: number | null = null;
  for (const line of vramRaw.split("\n")) {
    const cols = line.split(",").map((s) => s.trim());
    if (cols.length >= 2 && parseInt(cols[0], 10) === pid) {
      const mb = parseInt(cols[1], 10);
      if (!isNaN(mb)) vramMB = mb;
      break;
    }
  }

  // Parse RAM from VmRSS (in kB)
  let ramMB: number | null = null;
  const rssMatch = statusRaw.match(/VmRSS:\s+(\d+)\s+kB/);
  if (rssMatch) {
    ramMB = Math.round(parseInt(rssMatch[1], 10) / 1024);
  }

  return { vramMB, ramMB };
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
