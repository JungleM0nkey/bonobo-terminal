import { describe, it, expect } from "bun:test";
import { DEFAULT_MCP_SERVERS } from "../../config/mcpServers.js";
import { MELMBOX_HOST, RAIDBOX_HOST } from "../../config/networkRegistry.js";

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
