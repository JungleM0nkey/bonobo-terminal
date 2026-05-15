import { afterEach, beforeEach, describe, it, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  McpClientService,
  type McpServerConfig,
} from "../../../services/mcp/mcpClient.js";
import {
  getMcpServers,
  _invalidateMcpServersCacheForTesting,
} from "../../../config/mcpServersStore.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeService(): McpClientService {
  return new McpClientService();
}

// ---------------------------------------------------------------------------
// Config validation
// ---------------------------------------------------------------------------

describe("McpClientService — config validation", () => {
  let svc: McpClientService;

  beforeEach(() => {
    svc = makeService();
  });

  it("rejects config with empty name", async () => {
    await expect(
      svc.connect({ name: "", transport: "sse", url: "http://x" }),
    ).rejects.toThrow("non-empty name");
  });

  it("rejects SSE config without url", async () => {
    await expect(
      svc.connect({ name: "no-url", transport: "sse" }),
    ).rejects.toThrow("requires a url");
  });

  it("rejects SSE config with invalid url", async () => {
    await expect(
      svc.connect({ name: "bad-url", transport: "sse", url: "not-a-url" }),
    ).rejects.toThrow("invalid url");
  });

  it("rejects stdio config without command", async () => {
    await expect(
      svc.connect({ name: "no-cmd", transport: "stdio" }),
    ).rejects.toThrow("requires a command");
  });

  it("rejects streamable-http config without url", async () => {
    await expect(
      svc.connect({ name: "no-url-sh", transport: "streamable-http" }),
    ).rejects.toThrow("requires a url");
  });

  it("rejects streamable-http config with invalid url", async () => {
    await expect(
      svc.connect({ name: "bad-url-sh", transport: "streamable-http", url: "not-a-url" }),
    ).rejects.toThrow("invalid url");
  });

  it("rejects unsupported transport", async () => {
    await expect(
      svc.connect({
        name: "bad-transport",
        transport: "websocket" as "sse",
      }),
    ).rejects.toThrow("unsupported transport");
  });
});

// ---------------------------------------------------------------------------
// Connection pool management (without real servers)
// ---------------------------------------------------------------------------

describe("McpClientService — connection pool introspection", () => {
  let svc: McpClientService;

  beforeEach(() => {
    svc = makeService();
  });

  it("starts with no connected servers", () => {
    expect(svc.getConnectedServers()).toEqual([]);
  });

  it("isConnected returns false for unknown server", () => {
    expect(svc.isConnected("nonexistent")).toBe(false);
  });

  it("getCachedTools returns empty for unknown server", () => {
    expect(svc.getCachedTools("nonexistent")).toEqual([]);
  });

  it("getCachedTools returns empty when no servers connected", () => {
    expect(svc.getCachedTools()).toEqual([]);
  });

  it("disconnect is a no-op for unknown server", async () => {
    // Should not throw.
    await svc.disconnect("ghost");
  });

  it("disconnectAll is safe with no connections", async () => {
    await svc.disconnectAll();
    expect(svc.getConnectedServers()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Error handling for tool operations on disconnected servers
// ---------------------------------------------------------------------------

describe("McpClientService — error handling", () => {
  let svc: McpClientService;

  beforeEach(() => {
    svc = makeService();
  });

  it("callTool throws for unknown server", async () => {
    await expect(
      svc.callTool("missing-server", "some_tool", {}),
    ).rejects.toThrow('not connected');
  });

  it("callTool error includes connected server names", async () => {
    await expect(
      svc.callTool("missing-server", "some_tool", {}),
    ).rejects.toThrow("Connected servers: []");
  });

  it("listTools throws for unknown server name", async () => {
    await expect(svc.listTools("missing")).rejects.toThrow("not connected");
  });

  it("listTools returns empty array when no servers connected (all mode)", async () => {
    const tools = await svc.listTools();
    expect(tools).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Default server configs
// ---------------------------------------------------------------------------

describe("getMcpServers (with runtime)", () => {
  let dir: string;

  beforeEach(() => {
    // Post-Phase-G the URL-bearing entries only materialize when the
    // host they reference exists in the capabilities runtime. Install a
    // runtime fixture so the structural assertions below see populated
    // crawl4ai / searxng URLs.
    dir = mkdtempSync(join(tmpdir(), "mcp-client-default-"));
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    hosts.upsert({ id: "melmbox", label: "melmbox", hostname: "melmbox", createdAt: "1", services: [] });
    hosts.upsert({ id: "raidbox", label: "raidbox", hostname: "raidbox", createdAt: "1", services: [] });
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
  });

  afterEach(() => {
    _setCapabilitiesRuntimeForTesting(null);
    _invalidateMcpServersCacheForTesting();
    rmSync(dir, { recursive: true, force: true });
  });

  it("contains crawl4ai as an SSE server", () => {
    const crawl4ai = getMcpServers().find((s) => s.name === "crawl4ai");
    expect(crawl4ai).toBeDefined();
    expect(crawl4ai!.transport).toBe("sse");
    expect(crawl4ai!.url).toContain("11235");
    expect(crawl4ai!.enabled).toBe(true);
  });

  it("contains searxng as a streamable-http server", () => {
    const searxng = getMcpServers().find((s) => s.name === "searxng");
    expect(searxng).toBeDefined();
    expect(searxng!.transport).toBe("streamable-http");
    expect(searxng!.url).toContain("3000/mcp");
    expect(searxng!.enabled).toBe(true);
  });

  it("contains metube as a stdio server", () => {
    const metube = getMcpServers().find((s) => s.name === "metube");
    expect(metube).toBeDefined();
    expect(metube!.transport).toBe("stdio");
    expect(metube!.command).toBe("uvx");
    expect(metube!.enabled).toBe(true);
  });

  it("all configs have valid structure", () => {
    for (const cfg of getMcpServers()) {
      expect(typeof cfg.name).toBe("string");
      expect(cfg.name.length).toBeGreaterThan(0);
      expect(["sse", "stdio", "streamable-http"]).toContain(cfg.transport);

      if (cfg.transport === "sse" || cfg.transport === "streamable-http") {
        expect(typeof cfg.url).toBe("string");
        // Validate URL is parseable.
        expect(() => new URL(cfg.url!)).not.toThrow();
      }

      if (cfg.transport === "stdio") {
        expect(typeof cfg.command).toBe("string");
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Connection failure handling (real network — will fail immediately)
// ---------------------------------------------------------------------------

describe("McpClientService — connection failures", () => {
  let svc: McpClientService;

  beforeEach(() => {
    svc = makeService();
  });

  it("connect wraps transport errors with server name", async () => {
    // Port 1 is almost certainly not running an MCP server.
    const cfg: McpServerConfig = {
      name: "unreachable",
      transport: "sse",
      url: "http://127.0.0.1:1/mcp/sse",
    };

    await expect(svc.connect(cfg)).rejects.toThrow(
      /Failed to connect to MCP server "unreachable"/,
    );

    // Should not leave a dangling entry.
    expect(svc.isConnected("unreachable")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// mapToolsResponse — annotation + title passthrough
// ---------------------------------------------------------------------------

import { mapToolsResponse } from "../../../services/mcp/mcpClient.js";
import type { ToolAnnotations } from "../../../types/index.js";

describe("mapToolsResponse — annotation + title passthrough", () => {
  it("copies title from SDK response into McpToolInfo", () => {
    const response = {
      tools: [
        { name: "foo", description: "Foo tool", inputSchema: { type: "object", properties: {} }, title: "Friendly Foo" },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Friendly Foo");
  });

  it("copies annotations from SDK response into McpToolInfo", () => {
    const annotations: ToolAnnotations = {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    };
    const response = {
      tools: [
        { name: "bar", description: "Bar tool", inputSchema: { type: "object", properties: {} }, annotations },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result).toHaveLength(1);
    expect(result[0].annotations).toEqual(annotations);
  });

  it("preserves undefined for missing title/annotations (backward compat with old MCP servers)", () => {
    const response = {
      tools: [
        { name: "baz", description: "Baz", inputSchema: { type: "object", properties: {} } },
      ],
    };
    const result = mapToolsResponse("testserver", response as never);
    expect(result[0].title).toBeUndefined();
    expect(result[0].annotations).toBeUndefined();
  });

  it("populates qualifiedName + serverName + name + description + inputSchema unchanged", () => {
    const response = {
      tools: [
        { name: "qux", description: "Qux desc", inputSchema: { type: "object", properties: { x: { type: "string" } } }, title: "Qux" },
      ],
    };
    const result = mapToolsResponse("myserver", response as never);
    expect(result[0]).toMatchObject({
      qualifiedName: "myserver.qux",
      name: "qux",
      serverName: "myserver",
      description: "Qux desc",
    });
    expect(result[0].inputSchema).toEqual({ type: "object", properties: { x: { type: "string" } } });
  });
});

// ── Trust resolution ────────────────────────────────────────────────────

import { defaultTrust, effectiveTrust } from "../../../services/mcp/mcpClient.js";

describe("defaultTrust — transport-derived default", () => {
  it("trusts stdio (locally-installed binary)", () => {
    expect(defaultTrust("stdio")).toBe(true);
  });

  it("does not trust sse (network-reachable)", () => {
    expect(defaultTrust("sse")).toBe(false);
  });

  it("does not trust streamable-http (network-reachable)", () => {
    expect(defaultTrust("streamable-http")).toBe(false);
  });
});

describe("effectiveTrust — explicit overrides default", () => {
  it("explicit trustAnnotations: true on sse → trusted", () => {
    const cfg: McpServerConfig = { name: "x", transport: "sse", trustAnnotations: true };
    expect(effectiveTrust(cfg)).toBe(true);
  });

  it("explicit trustAnnotations: false on stdio → untrusted", () => {
    const cfg: McpServerConfig = { name: "x", transport: "stdio", trustAnnotations: false };
    expect(effectiveTrust(cfg)).toBe(false);
  });

  it("missing trustAnnotations falls through to defaultTrust(transport)", () => {
    const stdio: McpServerConfig = { name: "x", transport: "stdio" };
    expect(effectiveTrust(stdio)).toBe(true);
    const sse: McpServerConfig = { name: "y", transport: "sse" };
    expect(effectiveTrust(sse)).toBe(false);
  });
});
