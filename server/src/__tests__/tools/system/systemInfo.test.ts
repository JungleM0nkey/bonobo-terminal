import { afterEach, beforeEach, describe, it, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  formatHardware,
  formatNetwork,
  formatServices,
  formatOs,
  getCached,
  clearCache,
  CACHE_TTL_MS,
} from "../../../tools/system/systemInfo.js";
import type { HostMetrics } from "../../../services/metrics/resourceCollector.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { HOST_LOCAL_ID } from "../../../services/hosts/seedHostLocal.js";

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
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sysinfo-"));
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    hosts.upsert({
      id: HOST_LOCAL_ID,
      label: "Local Workstation",
      hostname: "localhost",
      createdAt: "1",
      services: [],
    });
    hosts.upsert({
      id: "melmbox",
      label: "Melmbox",
      hostname: "192.168.30.50",
      role: "inference-server",
      createdAt: "1",
      services: [
        { providerId: "ollama", port: 11434, enabled: true, auth: null, displayName: "Ollama" },
      ],
    });
    hosts.upsert({
      id: "raidbox",
      label: "Raidbox",
      hostname: "192.168.20.2",
      createdAt: "1",
      services: [],
    });
    const breaker = createBreaker({ now: () => 0 });
    const resolver = createResolver({ hosts, bindings, breaker });
    const runtime: CapabilitiesRuntime = {
      resolver, hosts, bindings,
      hostHealthEmitter: new EventEmitter(),
      circuitStateEmitter: new EventEmitter(),
      monitor: null,
    };
    _setCapabilitiesRuntimeForTesting(runtime);
  });

  afterEach(() => {
    _setCapabilitiesRuntimeForTesting(null);
    rmSync(dir, { recursive: true, force: true });
  });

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
        ["Qdrant (melmbox:6333)", false],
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

  it("handles no preset and no native tools", () => {
    const result = formatServices({
      llamaStatus: "stopped",
      llamaPreset: null,
      nativeTools: false,
      serviceProbes: new Map(),
      mcpServers: [],
    });

    expect(result).toContain("llama-server: stopped");
    expect(result).not.toContain("(");
    expect(result).toContain("MCP servers: none connected");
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

  it("has correct TTL constant", () => {
    expect(CACHE_TTL_MS).toBe(30_000);
  });
});
