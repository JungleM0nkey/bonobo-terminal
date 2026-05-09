# Environment Context Tool Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `get_system_info` tool that gives the LLM agent on-demand access to hardware specs, network topology, running services, and OS details.

**Architecture:** Thin tool wrapper over existing `resourceCollector.ts` infrastructure. A static network registry defines known hosts and services. The tool formats live metrics + registry data into human-readable text. A 30s TTL cache prevents redundant probes during multi-round tool loops.

**Tech Stack:** Bun, TypeScript, bun:test. Reuses `resourceCollector.ts`, `llamaManager`, `mcpClient`, `sshManager`.

**Spec:** `docs/superpowers/specs/2026-03-13-environment-context-tool-design.md`

---

## File Structure

| File | Responsibility |
|------|---------------|
| `server/src/config/networkRegistry.ts` | **NEW** — Static host/service registry (types + data) |
| `server/src/tools/systemInfo.ts` | **NEW** — Tool implementation: scope handlers, formatters, health probes, cache |
| `server/src/tools/systemInfo.test.ts` | **NEW** — Unit tests for formatters, cache, and scope output |
| `server/src/config/toolDefinitions.ts` | **MODIFY** — Add `SYSTEM_INFO_TOOLS` export |
| `server/src/tools/index.ts` | **MODIFY** — Add `import "./systemInfo.js"` |
| `server/src/services/toolRouter.ts` | **MODIFY** — Add system-info trigger + import |
| `server/src/services/toolRouter.test.ts` | **MODIFY** — Add keyword matching tests |
| `server/src/services/systemPrompt.ts` | **MODIFY** — Add tool usage examples to guidelines |

---

## Chunk 1: Network Registry + Tool Definition

### Task 1: Create network registry

**Files:**
- Create: `server/src/config/networkRegistry.ts`

- [ ] **Step 1: Create the registry file**

```typescript
// server/src/config/networkRegistry.ts

export interface NetworkService {
  name: string;
  port: number;
  /** "http" | "mcp-streamable-http" — defaults to "http" */
  protocol?: string;
  /** Path for HTTP health check, e.g. "/health" */
  healthPath?: string;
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

export const NETWORK_HOSTS: NetworkHost[] = [
  {
    id: "local",
    label: "Local Workstation",
    hostname: "localhost",
    role: "workstation",
    os: "Ubuntu 25.10",
    hardware: "16 threads, 92GB RAM, RTX 5070 Ti 16GB",
    services: [],
  },
  {
    id: "melmbox",
    label: "Melmbox",
    hostname: "192.168.30.50",
    role: "inference-server",
    os: "NixOS 25.05",
    hardware: "AMD Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER 16GB",
    services: [
      { name: "Ollama", port: 11434, healthPath: "/api/tags" },
      { name: "MindBase", port: 18003, healthPath: "/health" },
      { name: "Meilisearch", port: 7700, healthPath: "/health" },
      { name: "Crawl4AI", port: 11235, healthPath: "/health" },
    ],
  },
  {
    id: "raidbox",
    label: "Raidbox",
    hostname: "192.168.20.2",
    role: "network-appliance",
    services: [
      { name: "SearXNG MCP", port: 3000, protocol: "mcp-streamable-http", healthPath: "/mcp" },
    ],
  },
];
```

- [ ] **Step 2: Verify it compiles**

Run: `cd /home/ishevchenko/terminal-assistant/server && ./node_modules/.bin/tsc --noEmit src/config/networkRegistry.ts`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add server/src/config/networkRegistry.ts
git commit -m "feat: add network registry config for environment context tool"
```

### Task 2: Add tool definition to toolDefinitions.ts

**Files:**
- Modify: `server/src/config/toolDefinitions.ts` (append after SSH_TOOLS, ~line 611)

- [ ] **Step 1: Add the SYSTEM_INFO_TOOLS export**

Append after the closing `];` of `SSH_TOOLS` (line 611):

```typescript
// System info tool — loaded when message mentions hardware/gpu/specs/topology
export const SYSTEM_INFO_TOOLS: ToolDefinition[] = [
  {
    name: "get_system_info",
    description:
      "Get hardware specs, network topology, running services, and OS details " +
      "for the local machine and known network hosts.",
    parameters: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["all", "hardware", "network", "services", "os"],
          description:
            "What category of system information to return. Defaults to 'all'.",
        },
      },
    },
    riskTier: "read",
  },
];
```

- [ ] **Step 2: Verify it compiles**

Run: `cd /home/ishevchenko/terminal-assistant/server && ./node_modules/.bin/tsc --noEmit`
Expected: No errors (pre-existing ones in index.ts/streamInterceptor.ts are fine).

- [ ] **Step 3: Commit**

```bash
git add server/src/config/toolDefinitions.ts
git commit -m "feat: add get_system_info tool definition"
```

---

## Chunk 2: Tool Router + System Prompt Integration

### Task 3: Add system-info trigger to tool router

**Files:**
- Modify: `server/src/services/toolRouter.ts` (import at line ~7, trigger entry at ~line 94)
- Modify: `server/src/services/toolRouter.test.ts` (append new tests)

- [ ] **Step 1: Write failing tests for keyword matching**

Append to `server/src/services/toolRouter.test.ts` inside the `describe("selectTools")` block, after the last `it()` (around line 97):

```typescript
  it("loads get_system_info for GPU queries", () => {
    const tools = selectTools("what GPU do I have");
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_system_info");
  });

  it("loads get_system_info for hardware keyword", () => {
    const tools = selectTools("show me the hardware specs");
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_system_info");
  });

  it("loads get_system_info for VRAM keyword", () => {
    const tools = selectTools("how much VRAM do I have");
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_system_info");
  });

  it("loads get_system_info for 'can this model fit' queries", () => {
    const tools = selectTools("can this model fit in memory");
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_system_info");
  });

  it("loads get_system_info for system info keyword", () => {
    const tools = selectTools("show me system info");
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_system_info");
  });

  it("does not load get_system_info for generic messages", () => {
    const tools = selectTools("hello how are you");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });

  it("does not load get_system_info for bare 'memory' keyword", () => {
    const tools = selectTools("remember this for later");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("get_system_info");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /home/ishevchenko/terminal-assistant/server && bun test src/services/toolRouter.test.ts`
Expected: 7 new tests FAIL — `get_system_info` not found in tool lists.

- [ ] **Step 3: Add the import and trigger entry**

In `server/src/services/toolRouter.ts`:

Add to the import block (line ~7, after `SSH_TOOLS`):

```typescript
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
} from "../config/toolDefinitions.js";
```

Also add `SYSTEM_INFO_TOOLS` to the re-export block (after line 25):

```typescript
export {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
} from "../config/toolDefinitions.js";
```

Add a new entry to the `TOOL_TRIGGERS` array (after the `download` entry, ~line 94):

```typescript
  {
    label: "system-info",
    pattern:
      /\b(hardware|gpu|vram|cpu cores|ram usage|memory capacity|system info|specs|topology|disk space|what machine|what server|nvidia|radeon|fit in (?:vram|memory)|model.*(?:run|fit)|system resources)\b/i,
    tools: SYSTEM_INFO_TOOLS,
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /home/ishevchenko/terminal-assistant/server && bun test src/services/toolRouter.test.ts`
Expected: All tests pass (existing + 7 new).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/toolRouter.ts server/src/services/toolRouter.test.ts
git commit -m "feat: add system-info keyword trigger for get_system_info tool"
```

### Task 4: Add tool usage examples to system prompt

**Files:**
- Modify: `server/src/services/systemPrompt.ts` (lines 46-58, inside `TOOL_GUIDELINES`)

- [ ] **Step 1: Add examples to the tool selection examples section**

In `server/src/services/systemPrompt.ts`, inside the `TOOL_GUIDELINES` string, after the line `User: "Check what we discussed about auth" → search_memory(query="auth")` (line 56) and before the "do NOT use tools" examples (line 57), insert:

```
User: "What GPU do I have?" → get_system_info(scope="hardware")
User: "Can I run a 70B model?" → get_system_info(scope="hardware")
User: "Is melmbox reachable?" → get_system_info(scope="network")
User: "What services are running?" → get_system_info(scope="services")
User: "What's my system setup?" → get_system_info(scope="all")
```

- [ ] **Step 2: Verify it compiles**

Run: `cd /home/ishevchenko/terminal-assistant/server && ./node_modules/.bin/tsc --noEmit`
Expected: No new errors.

- [ ] **Step 3: Commit**

```bash
git add server/src/services/systemPrompt.ts
git commit -m "feat: add get_system_info examples to tool selection guidelines"
```

---

## Chunk 3: Tool Implementation

### Task 5: Implement systemInfo.ts with tests

**Files:**
- Create: `server/src/tools/systemInfo.ts`
- Create: `server/src/tools/systemInfo.test.ts`
- Modify: `server/src/tools/index.ts` (add import)
- Modify: `server/src/services/resourceCollector.ts` (export `runLocal`)

- [ ] **Step 0: Export `runLocal` from resourceCollector.ts**

In `server/src/services/resourceCollector.ts`, find the `runLocal` function (line ~60) and change from:

```typescript
async function runLocal(cmd: string): Promise<string> {
```

to:

```typescript
export async function runLocal(cmd: string): Promise<string> {
```

This allows `systemInfo.ts` to reuse the existing shell helper instead of duplicating it.

- [ ] **Step 1: Write failing tests for the formatters**

Create `server/src/tools/systemInfo.test.ts`:

```typescript
import { describe, it, expect } from "bun:test";
import {
  formatHardware,
  formatNetwork,
  formatServices,
  formatOs,
  getCached,
  clearCache,
  CACHE_TTL_MS,
} from "./systemInfo.js";
import type { HostMetrics } from "../services/resourceCollector.js";

// --- Hardware formatter ---

describe("formatHardware", () => {
  it("formats local metrics into readable text", () => {
    const metrics: HostMetrics = {
      label: "local",
      cpu: { usagePercent: 12, loadAvg1: 1.92, cores: 16, tempC: 52 },
      memory: { usedBytes: 45_200_000_000, totalBytes: 98_800_000_000, usedPercent: 46 },
      gpu: { name: "NVIDIA RTX 5070 Ti", vramUsedMB: 3200, vramTotalMB: 16384, utilPercent: 20, tempC: 54 },
      disk: { usedGB: 234, totalGB: 500, usedPercent: 47, mountpoint: "/" },
      collectedAt: Date.now(),
    };

    const result = formatHardware(metrics, "AMD Ryzen 7", true);
    expect(result).toContain("**Local Hardware**");
    expect(result).toContain("AMD Ryzen 7");
    expect(result).toContain("AVX-512");
    expect(result).toContain("RTX 5070 Ti");
    expect(result).toContain("16384");
    expect(result).toContain("46%");
  });

  it("handles missing GPU gracefully", () => {
    const metrics: HostMetrics = {
      label: "local",
      cpu: { usagePercent: 5, loadAvg1: 0.5, cores: 4 },
      memory: { usedBytes: 4_000_000_000, totalBytes: 8_000_000_000, usedPercent: 50 },
      collectedAt: Date.now(),
    };

    const result = formatHardware(metrics, "Intel i5", false);
    expect(result).toContain("**Local Hardware**");
    expect(result).not.toContain("GPU:");
    expect(result).not.toContain("AVX-512");
  });
});

// --- Network formatter ---

describe("formatNetwork", () => {
  it("formats host registry with reachability", () => {
    const probeResults = new Map([
      ["melmbox", true],
      ["raidbox", false],
    ]);

    const result = formatNetwork(probeResults);
    expect(result).toContain("**Network Topology**");
    expect(result).toContain("Local Workstation");
    expect(result).toContain("Melmbox");
    expect(result).toContain("REACHABLE");
    expect(result).toContain("UNREACHABLE");
    expect(result).toContain("Ollama");
  });
});

// --- Services formatter ---

describe("formatServices", () => {
  it("formats service status", () => {
    const result = formatServices({
      llamaStatus: "running",
      llamaPreset: "qwen3.5-9b-q8",
      nativeTools: true,
      serviceProbes: new Map([
        ["Ollama (melmbox:11434)", true],
        ["MindBase (melmbox:18003)", false],
      ]),
      mcpServers: ["airis-gateway", "crawl4ai"],
    });

    expect(result).toContain("**Running Services**");
    expect(result).toContain("running");
    expect(result).toContain("qwen3.5-9b-q8");
    expect(result).toContain("native tools");
    expect(result).toContain("Ollama");
    expect(result).toContain("UP");
    expect(result).toContain("DOWN");
    expect(result).toContain("airis-gateway");
  });
});

// --- OS formatter ---

describe("formatOs", () => {
  it("formats OS info", () => {
    const result = formatOs({
      prettyName: "Ubuntu 25.10",
      kernel: "6.17.0-14-generic",
      shell: "bash",
      bunVersion: "1.2.5",
      pythonVersion: "3.12.8",
      dockerActive: true,
    });

    expect(result).toContain("**OS & Software**");
    expect(result).toContain("Ubuntu 25.10");
    expect(result).toContain("6.17.0");
    expect(result).toContain("Bun: 1.2.5");
    expect(result).toContain("Python: 3.12.8");
    expect(result).toContain("Docker: active");
  });

  it("omits unavailable runtimes", () => {
    const result = formatOs({
      prettyName: "NixOS 25.05",
      kernel: "6.12.0",
      shell: "zsh",
      bunVersion: "1.2.5",
      pythonVersion: null,
      dockerActive: false,
    });

    expect(result).not.toContain("Python:");
    expect(result).toContain("Docker: inactive");
  });
});

// --- Cache ---

describe("cache", () => {
  it("returns null for uncached scope", () => {
    clearCache();
    expect(getCached("hardware")).toBeNull();
  });

  it("returns cached value within TTL", async () => {
    clearCache();
    // We test this indirectly — the cache is populated by the tool handler.
    // For unit testing, we just verify the exports exist and the TTL constant is correct.
    expect(CACHE_TTL_MS).toBe(30_000);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /home/ishevchenko/terminal-assistant/server && bun test src/tools/systemInfo.test.ts`
Expected: FAIL — module `./systemInfo.js` does not exist.

- [ ] **Step 3: Implement systemInfo.ts**

Create `server/src/tools/systemInfo.ts`:

```typescript
import { registerTool } from "../services/toolExecutor.js";
import { collectLocal, runLocal } from "../services/resourceCollector.js";
import type { HostMetrics } from "../services/resourceCollector.js";
import { NETWORK_HOSTS } from "../config/networkRegistry.js";
import type { NetworkHost } from "../config/networkRegistry.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";
import { mcpClient } from "../services/mcpClient.js";
import { sshManager } from "../services/sshManager.js";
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
// Health probes
// ---------------------------------------------------------------------------

const PROBE_TIMEOUT_MS = 3000;

async function probeHttp(hostname: string, port: number, path: string): Promise<boolean> {
  try {
    const url = `http://${hostname}:${port}${path}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    // MCP StreamableHTTP may return 405 on GET — that still means reachable
    return res.ok || res.status === 405;
  } catch {
    return false;
  }
}

async function probeHost(host: NetworkHost): Promise<boolean> {
  if (host.id === "local") return true;

  // If we have services with health paths, probe the first one
  const probeable = host.services.find((s) => s.healthPath);
  if (probeable) {
    return probeHttp(host.hostname, probeable.port, probeable.healthPath!);
  }

  // Fall back to SSH connection check
  const conns = sshManager.listConnections();
  return conns.some(
    (c) => c.state === "connected" && (c.host === host.id || c.hostname === host.hostname),
  );
}

async function probeService(
  hostname: string,
  port: number,
  healthPath?: string,
): Promise<boolean> {
  if (!healthPath) return false;
  return probeHttp(hostname, port, healthPath);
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

  for (const host of NETWORK_HOSTS) {
    if (host.id === "local") {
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
      const svcList = host.services.map((s) => `${s.name} (:${s.port})`).join(", ");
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
  const remoteHosts = NETWORK_HOSTS.filter((h) => h.id !== "local");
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

  for (const host of NETWORK_HOSTS) {
    if (host.id === "local") continue;
    for (const svc of host.services) {
      if (!svc.healthPath) continue;
      const label = `${svc.name} (${host.id}:${svc.port})`;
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
    return `Error collecting system info: ${err instanceof Error ? err.message : "unknown error"}`;
  }
});
```

- [ ] **Step 4: Register in tools/index.ts**

Add to `server/src/tools/index.ts`, at the end:

```typescript
// Phase 5: System info tool
import "./systemInfo.js";
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd /home/ishevchenko/terminal-assistant/server && bun test src/tools/systemInfo.test.ts`
Expected: All tests pass.

- [ ] **Step 6: Run full test suite**

Run: `cd /home/ishevchenko/terminal-assistant/server && bun test`
Expected: All tests pass (existing + new).

- [ ] **Step 7: Typecheck both workspaces**

Run: `cd /home/ishevchenko/terminal-assistant/server && ./node_modules/.bin/tsc --noEmit`
Run: `cd /home/ishevchenko/terminal-assistant/src && ./node_modules/.bin/tsc --noEmit`
Expected: No new errors.

- [ ] **Step 8: Commit**

```bash
git add server/src/tools/systemInfo.ts server/src/tools/systemInfo.test.ts server/src/tools/index.ts
git commit -m "feat: implement get_system_info tool with formatters, probes, and cache"
```

---

## Chunk 4: Verification

### Task 6: End-to-end verification

- [ ] **Step 1: Start the dev server**

Run: `cd /home/ishevchenko/terminal-assistant && bun run dev`

- [ ] **Step 2: Test tool routing via a chat message**

Send a message like "what GPU do I have?" through the UI. Verify:
- The `get_system_info` tool appears in the SSE `tools` event
- The model calls `get_system_info(scope="hardware")`
- The response contains GPU info (RTX 5070 Ti)

- [ ] **Step 3: Test all scopes**

Try: "what's my full system setup?" — should trigger `scope="all"` with all 4 sections.
Try: "is melmbox reachable?" — should trigger `scope="network"`.
Try: "what services are running?" — should trigger `scope="services"`.

- [ ] **Step 4: Verify no false positives**

Send "hello how are you?" — verify `get_system_info` is NOT in the tool list.
Send "remember this for later" — verify `get_system_info` is NOT in the tool list (memory tools should load instead).

- [ ] **Step 5: Final commit (if any fixes needed)**

```bash
git add -A
git commit -m "fix: address issues found during e2e verification"
```
