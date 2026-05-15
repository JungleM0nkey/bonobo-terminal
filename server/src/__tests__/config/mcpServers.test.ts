import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { DEFAULT_MCP_SERVERS } from "../../config/mcpServers.js";
import {
  getMcpServers,
  _invalidateMcpServersCacheForTesting,
} from "../../config/mcpServersStore.js";
import { MELMBOX_HOST, RAIDBOX_HOST } from "../../config/networkRegistry.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";

// ---------------------------------------------------------------------------
// DEFAULT_MCP_SERVERS — structure validation
// ---------------------------------------------------------------------------

describe("DEFAULT_MCP_SERVERS", () => {
  it("is a non-empty array", () => {
    expect(Array.isArray(DEFAULT_MCP_SERVERS)).toBe(true);
    expect(DEFAULT_MCP_SERVERS.length).toBeGreaterThan(0);
  });

  it("each entry has a non-empty name", () => {
    for (const server of DEFAULT_MCP_SERVERS) {
      expect(typeof server.name).toBe("string");
      expect(server.name.length).toBeGreaterThan(0);
    }
  });

  it("each entry has a valid transport type", () => {
    const validTransports = new Set(["sse", "stdio", "streamable-http"]);
    for (const server of DEFAULT_MCP_SERVERS) {
      expect(validTransports.has(server.transport)).toBe(true);
    }
  });

  it("SSE and streamable-http entries have a url", () => {
    const urlTransports = new Set(["sse", "streamable-http"]);
    for (const server of DEFAULT_MCP_SERVERS) {
      if (urlTransports.has(server.transport)) {
        expect(typeof server.url).toBe("string");
        expect(server.url!.length).toBeGreaterThan(0);
      }
    }
  });

  it("stdio entries have a command", () => {
    for (const server of DEFAULT_MCP_SERVERS) {
      if (server.transport === "stdio") {
        expect(typeof server.command).toBe("string");
        expect(server.command!.length).toBeGreaterThan(0);
      }
    }
  });

  it("all names are unique", () => {
    const names = DEFAULT_MCP_SERVERS.map((s) => s.name);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });
});

// ---------------------------------------------------------------------------
// Host constants — no hardcoded IPs in config
// ---------------------------------------------------------------------------

describe("MCP servers use host constants from networkRegistry", () => {
  it("MELMBOX_HOST is defined and non-empty", () => {
    expect(typeof MELMBOX_HOST).toBe("string");
    expect(MELMBOX_HOST.length).toBeGreaterThan(0);
  });

  it("RAIDBOX_HOST is defined and non-empty", () => {
    expect(typeof RAIDBOX_HOST).toBe("string");
    expect(RAIDBOX_HOST.length).toBeGreaterThan(0);
  });

  it("SSE/streamable-http URLs reference MELMBOX_HOST or RAIDBOX_HOST, not hardcoded IPs", () => {
    const urlServers = DEFAULT_MCP_SERVERS.filter((s) => s.url);
    expect(urlServers.length).toBeGreaterThan(0);

    for (const server of urlServers) {
      const url = server.url!;
      // The URL should contain one of the host constants
      const usesHostConstant =
        url.includes(MELMBOX_HOST) || url.includes(RAIDBOX_HOST);
      expect(usesHostConstant).toBe(true);
    }
  });

  it("metube env references MELMBOX_HOST", () => {
    const metube = DEFAULT_MCP_SERVERS.find((s) => s.name === "metube");
    expect(metube).toBeDefined();
    expect(metube!.env?.METUBE_URL).toContain(MELMBOX_HOST);
  });
});

// ---------------------------------------------------------------------------
// Known servers — expected entries exist
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Phase F — host-store-resolved URLs (binding flip propagates)
// ---------------------------------------------------------------------------

describe("getMcpServers() resolves hostnames via capabilities runtime", () => {
  let dir: string;
  // Env-var overrides take precedence over the resolver. Operator-set values
  // from server/.env would mask the runtime-driven URLs we're asserting on;
  // snapshot + restore around each case keeps the test environment-agnostic.
  const ENV_KEYS = [
    "CRAWL4AI_MCP_URL",
    "AIRIS_MCP_URL",
    "SEARXNG_MCP_URL",
    "METUBE_MCP_PACKAGE",
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mcpservers-"));
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    _setCapabilitiesRuntimeForTesting(null);
    _invalidateMcpServersCacheForTesting();
    rmSync(dir, { recursive: true, force: true });
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  function installRuntime(hostname: string): void {
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    hosts.upsert({
      id: "melmbox",
      label: "melmbox",
      hostname,
      createdAt: "1",
      services: [],
    });
    const breaker = createBreaker({ now: () => 0 });
    const resolver = createResolver({ hosts, bindings, breaker });
    const runtime: CapabilitiesRuntime = {
      resolver,
      hosts,
      bindings,
      hostHealthEmitter: new EventEmitter(),
      circuitStateEmitter: new EventEmitter(),
      monitor: null,
    };
    _setCapabilitiesRuntimeForTesting(runtime);
    _invalidateMcpServersCacheForTesting();
  }

  it("uses the bound hostname for melmbox-backed URLs after a runtime swap", () => {
    installRuntime("test-host");
    const servers = getMcpServers();
    const crawl4ai = servers.find((s) => s.name === "crawl4ai");
    expect(crawl4ai?.url).toBe("http://test-host:11235/mcp/sse");
    const airis = servers.find((s) => s.name === "airis");
    expect(airis?.url).toBe("http://test-host:9400/sse");
  });

  it("falls back to the registry MELMBOX_HOST constant when the runtime is dormant", () => {
    _setCapabilitiesRuntimeForTesting(null);
    _invalidateMcpServersCacheForTesting();
    const servers = getMcpServers();
    const crawl4ai = servers.find((s) => s.name === "crawl4ai");
    expect(crawl4ai?.url).toContain(MELMBOX_HOST);
  });
});

describe("expected MCP servers are present", () => {
  const names = () => DEFAULT_MCP_SERVERS.map((s) => s.name);

  it("includes crawl4ai", () => {
    expect(names()).toContain("crawl4ai");
  });

  it("includes airis", () => {
    expect(names()).toContain("airis");
  });

  it("includes searxng", () => {
    expect(names()).toContain("searxng");
  });

  it("includes metube", () => {
    expect(names()).toContain("metube");
  });
});
