import { registerTool } from "../../services/tools/toolExecutor.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { collectLocal, runLocal } from "../../services/metrics/resourceCollector.js";
import type { HostMetrics } from "../../services/metrics/resourceCollector.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { HOST_LOCAL_ID } from "../../services/hosts/seedHostLocal.js";
import type { Host } from "../../services/hosts/types.js";

/** Snapshot all hosts (local + remote) from the capabilities runtime. Returns
 *  an empty list when the runtime hasn't been initialized yet (tests). */
function topologyHosts(): Host[] {
  try {
    return getCapabilitiesRuntime().hosts.list();
  } catch {
    return [];
  }
}
import { llamaManager } from "../../services/llama/index.js";
import { findPreset } from "../../config/modelPresets.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { probeHost, probeService } from "../../utils/healthProbe.js";
import { release } from "os";

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

export const CACHE_TTL_MS = 30_000;

const cache = new Map<string, { data: string; ts: number }>();

export function getCached(scope: string): string | null {
  const entry = cache.get(scope);
  if (!entry || Date.now() - entry.ts > CACHE_TTL_MS) return null;
  return entry.data;
}

function setCache(scope: string, data: string): void {
  cache.set(scope, { data, ts: Date.now() });
}

export function clearCache(): void {
  cache.clear();
}

// ---------------------------------------------------------------------------
// Formatters (exported for testing)
// ---------------------------------------------------------------------------

function fmtBytes(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 10 ? `${Math.round(gb)}` : `${gb.toFixed(1)}`;
}

export function formatHardware(
  metrics: HostMetrics,
  cpuModel: string,
  hasAvx512: boolean,
): string {
  const lines: string[] = ["**Local Hardware**"];

  if (metrics.cpu) {
    const avx = hasAvx512 ? ", AVX-512" : "";
    const temp = metrics.cpu.tempC ? `, ${metrics.cpu.tempC}\u00B0C` : "";
    lines.push(
      `CPU: ${cpuModel} (${metrics.cpu.cores} threads${avx}) \u2014 load ${metrics.cpu.usagePercent}%${temp}`,
    );
  }

  if (metrics.memory) {
    lines.push(
      `RAM: ${fmtBytes(metrics.memory.usedBytes)} / ${fmtBytes(metrics.memory.totalBytes)} GB (${metrics.memory.usedPercent}%)`,
    );
  }

  if (metrics.gpu) {
    const temp = metrics.gpu.tempC ? `, ${metrics.gpu.tempC}\u00B0C` : "";
    lines.push(
      `GPU: ${metrics.gpu.name} \u2014 ${metrics.gpu.vramUsedMB} / ${metrics.gpu.vramTotalMB} MB VRAM (${metrics.gpu.utilPercent}%${temp})`,
    );
  }

  if (metrics.disk) {
    lines.push(
      `Disk: ${metrics.disk.usedGB} / ${metrics.disk.totalGB} GB (${metrics.disk.usedPercent}%) on ${metrics.disk.mountpoint}`,
    );
  }

  return lines.join("\n");
}

export function formatNetwork(probeResults: Map<string, boolean>): string {
  const lines: string[] = ["**Network Topology**"];

  for (const host of topologyHosts()) {
    if (host.id === HOST_LOCAL_ID) {
      lines.push(`${host.label} (this machine)`);
      if (host.os || host.hardware) {
        const parts = [host.os, host.hardware].filter(Boolean);
        lines.push(`  ${parts.join(", ")}`);
      }
      lines.push("");
      continue;
    }

    const reachable = probeResults.get(host.id) ?? false;
    const status = reachable ? "REACHABLE" : "UNREACHABLE";
    lines.push(`${host.label} (${host.hostname}) \u2014 ${status}`);

    if (host.role) lines.push(`  Role: ${host.role}${host.os ? `, OS: ${host.os}` : ""}`);
    if (host.hardware) lines.push(`  Hardware: ${host.hardware}`);
    if (host.services.length > 0) {
      const svcList = host.services
        .map((s) => `${s.displayName ?? s.providerId} (:${s.port})`)
        .join(", ");
      lines.push(`  Services: ${svcList}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

export function formatServices(info: {
  llamaStatus: string;
  llamaPreset: string | null;
  nativeTools: boolean;
  serviceProbes: Map<string, boolean>;
  mcpServers: string[];
}): string {
  const lines: string[] = ["**Running Services**"];

  // llama-server
  const parts: string[] = [];
  if (info.llamaPreset) parts.push(info.llamaPreset);
  if (info.nativeTools) parts.push("native tools enabled");
  const suffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  lines.push(`llama-server: ${info.llamaStatus}${suffix}`);

  // Remote service probes
  for (const [label, up] of info.serviceProbes) {
    lines.push(`${label}: ${up ? "UP" : "DOWN"}`);
  }

  // MCP servers
  if (info.mcpServers.length > 0) {
    lines.push(`MCP servers connected: ${info.mcpServers.join(", ")}`);
  } else {
    lines.push("MCP servers: none connected");
  }

  return lines.join("\n");
}

export function formatOs(info: {
  prettyName: string;
  kernel: string;
  shell: string;
  bunVersion: string;
  pythonVersion: string | null;
  dockerActive: boolean;
}): string {
  const lines: string[] = [
    "**OS & Software**",
    `Distro: ${info.prettyName}`,
    `Kernel: ${info.kernel}`,
    `Shell: ${info.shell}`,
    `Bun: ${info.bunVersion}`,
  ];

  if (info.pythonVersion) {
    lines.push(`Python: ${info.pythonVersion}`);
  }

  lines.push(`Docker: ${info.dockerActive ? "active" : "inactive"}`);

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Scope collectors
// ---------------------------------------------------------------------------

async function collectHardwareScope(): Promise<string> {
  const [metrics, cpuModelRaw, avx512Raw] = await Promise.all([
    collectLocal(),
    runLocal("grep 'model name' /proc/cpuinfo | head -1 | cut -d: -f2"),
    runLocal("grep -qm1 avx512 /proc/cpuinfo && echo yes || echo no"),
  ]);
  const cpuModel = cpuModelRaw.trim() || "Unknown CPU";
  const hasAvx512 = avx512Raw === "yes";
  return formatHardware(metrics, cpuModel, hasAvx512);
}

async function collectNetworkScope(): Promise<string> {
  const remoteHosts = topologyHosts().filter((h) => h.id !== HOST_LOCAL_ID);
  const results = await Promise.allSettled(
    remoteHosts.map((h) => probeHost(h)),
  );
  const probeResults = new Map<string, boolean>();
  for (let i = 0; i < remoteHosts.length; i++) {
    const r = results[i];
    probeResults.set(
      remoteHosts[i].id,
      r.status === "fulfilled" ? r.value : false,
    );
  }
  return formatNetwork(probeResults);
}

async function collectServicesScope(): Promise<string> {
  const config = llamaManager.getConfig();
  const preset = config.activePresetId ? findPreset(config.activePresetId) : null;

  let nativeTools = false;
  if (preset?.remote) {
    nativeTools = true;
  } else if (llamaManager.status === "running") {
    nativeTools = await llamaManager.supportsNativeTools();
  }

  // Probe remote services from all hosts
  const serviceProbes = new Map<string, boolean>();
  const probePromises: Promise<void>[] = [];

  for (const host of topologyHosts()) {
    if (host.id === HOST_LOCAL_ID) continue;
    for (const svc of host.services) {
      if (!svc.healthPath) continue;
      const label = `${svc.displayName ?? svc.providerId} (${host.id}:${svc.port})`;
      probePromises.push(
        probeService(host.hostname, svc.port, svc.healthPath).then((up) => {
          serviceProbes.set(label, up);
        }),
      );
    }
  }
  await Promise.allSettled(probePromises);

  const mcpServers = mcpClient.getConnectedServers();

  return formatServices({
    llamaStatus: llamaManager.status,
    llamaPreset: config.activePresetId ?? null,
    nativeTools,
    serviceProbes,
    mcpServers,
  });
}

async function collectOsScope(): Promise<string> {
  const [prettyNameRaw, pythonRaw, dockerRaw] = await Promise.all([
    runLocal("grep PRETTY_NAME /etc/os-release | cut -d= -f2 | tr -d '\"'"),
    runLocal("python3 --version 2>/dev/null | awk '{print $2}'"),
    runLocal("systemctl is-active docker 2>/dev/null || echo inactive"),
  ]);

  return formatOs({
    prettyName: prettyNameRaw || "Linux",
    kernel: release(),
    shell: process.env.SHELL?.split("/").pop() ?? "bash",
    bunVersion: typeof Bun !== "undefined" ? Bun.version : "unknown",
    pythonVersion: pythonRaw || null,
    dockerActive: dockerRaw === "active",
  });
}

// ---------------------------------------------------------------------------
// Main scope dispatcher
// ---------------------------------------------------------------------------

type Scope = "all" | "hardware" | "network" | "services" | "os";

const SCOPE_COLLECTORS: Record<Exclude<Scope, "all">, () => Promise<string>> = {
  hardware: collectHardwareScope,
  network: collectNetworkScope,
  services: collectServicesScope,
  os: collectOsScope,
};

async function collectScope(scope: Scope): Promise<string> {
  if (scope === "all") {
    const allCached = getCached("all");
    if (allCached) return allCached;
    // Run all scopes in parallel, cache each individually
    const scopes: Exclude<Scope, "all">[] = ["hardware", "network", "services", "os"];
    const results = await Promise.allSettled(
      scopes.map(async (s) => {
        const cached = getCached(s);
        if (cached) return cached;
        const data = await SCOPE_COLLECTORS[s]();
        setCache(s, data);
        return data;
      }),
    );

    const sections = results.map((r) =>
      r.status === "fulfilled" ? r.value : "Error collecting data",
    );
    const combined = sections.join("\n\n");
    setCache("all", combined);
    return combined;
  }

  const cached = getCached(scope);
  if (cached) return cached;

  const data = await SCOPE_COLLECTORS[scope]();
  setCache(scope, data);
  return data;
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

registerTool("get_system_info", async (args) => {
  const scope = (args.scope as Scope) || "all";
  const validScopes: Scope[] = ["all", "hardware", "network", "services", "os"];
  if (!validScopes.includes(scope)) {
    return `Error: invalid scope "${scope}". Valid: ${validScopes.join(", ")}`;
  }

  try {
    return await collectScope(scope);
  } catch (err) {
    return `Error collecting system info: ${getErrorMessage(err)}`;
  }
});
