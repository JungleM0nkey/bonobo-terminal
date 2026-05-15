import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  getMcpServers,
  getAllMcpServerEntries,
  _invalidateMcpServersCacheForTesting,
} from "../../config/mcpServersStore.js";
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
// Phase G — runtime-resolved hostnames, no hardcoded fallbacks
// ---------------------------------------------------------------------------

describe("getMcpServers — Phase G", () => {
  let dir: string;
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

  function installRuntime(opts: { melmbox?: string; raidbox?: string }): void {
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    if (opts.melmbox) {
      hosts.upsert({
        id: "melmbox", label: "melmbox", hostname: opts.melmbox,
        createdAt: "1", services: [],
      });
    }
    if (opts.raidbox) {
      hosts.upsert({
        id: "raidbox", label: "raidbox", hostname: opts.raidbox,
        createdAt: "1", services: [],
      });
    }
    const breaker = createBreaker({ now: () => 0 });
    const resolver = createResolver({ hosts, bindings, breaker });
    const runtime: CapabilitiesRuntime = {
      resolver, hosts, bindings,
      hostHealthEmitter: new EventEmitter(),
      circuitStateEmitter: new EventEmitter(),
      monitor: null,
    };
    _setCapabilitiesRuntimeForTesting(runtime);
    _invalidateMcpServersCacheForTesting();
  }

  it("substitutes the registered melmbox hostname into crawl4ai/airis URLs", () => {
    installRuntime({ melmbox: "test-host" });
    const servers = getMcpServers();
    const crawl4ai = servers.find((s) => s.name === "crawl4ai");
    expect(crawl4ai?.url).toBe("http://test-host:11235/mcp/sse");
    const airis = servers.find((s) => s.name === "airis");
    expect(airis?.url).toBe("http://test-host:9400/sse");
  });

  it("substitutes the registered raidbox hostname into searxng URLs", () => {
    installRuntime({ raidbox: "rb-host" });
    const servers = getMcpServers();
    const searxng = servers.find((s) => s.name === "searxng");
    expect(searxng?.url).toBe("http://rb-host:3000/mcp");
  });

  it("drops entries whose host is not registered (Path 2: no fallback IP)", () => {
    _setCapabilitiesRuntimeForTesting(null);
    _invalidateMcpServersCacheForTesting();
    const servers = getMcpServers();
    expect(servers.find((s) => s.name === "crawl4ai")).toBeUndefined();
    expect(servers.find((s) => s.name === "airis")).toBeUndefined();
    expect(servers.find((s) => s.name === "searxng")).toBeUndefined();
    expect(servers.find((s) => s.name === "metube")).toBeDefined();
  });

  it("CRAWL4AI_MCP_URL env override wins over the resolver", () => {
    installRuntime({ melmbox: "should-be-overridden" });
    process.env.CRAWL4AI_MCP_URL = "http://env-host:9999/mcp/sse";
    _invalidateMcpServersCacheForTesting();
    const servers = getMcpServers();
    const crawl4ai = servers.find((s) => s.name === "crawl4ai");
    expect(crawl4ai?.url).toBe("http://env-host:9999/mcp/sse");
  });
});

// ---------------------------------------------------------------------------
// Structural invariants — independent of host resolution
// ---------------------------------------------------------------------------

describe("getAllMcpServerEntries structural invariants", () => {
  beforeEach(() => {
    _invalidateMcpServersCacheForTesting();
  });
  afterEach(() => {
    _setCapabilitiesRuntimeForTesting(null);
    _invalidateMcpServersCacheForTesting();
  });

  it("returns a non-empty array (metube stdio always survives)", () => {
    const entries = getAllMcpServerEntries();
    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toBeGreaterThan(0);
  });

  it("each surviving entry has a non-empty name and valid transport", () => {
    const validTransports = new Set(["sse", "stdio", "streamable-http"]);
    for (const e of getAllMcpServerEntries()) {
      expect(typeof e.name).toBe("string");
      expect(e.name.length).toBeGreaterThan(0);
      expect(validTransports.has(e.transport)).toBe(true);
    }
  });

  it("all names are unique", () => {
    const names = getAllMcpServerEntries().map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
