import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateNetworkHosts } from "../../bootstrap/migrateNetworkHosts.js";
import { createHostStore } from "../../services/hosts/hostStore.js";

describe("migrateNetworkHosts", () => {
  let dir: string;
  let hostsPath: string;
  let legacyPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "migrate-"));
    hostsPath = join(dir, "hosts.json");
    legacyPath = join(dir, "network-hosts.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function legacyContent(): string {
    return JSON.stringify({
      hosts: [
        { id: "local", label: "Local", hostname: "localhost", role: "workstation",
          services: [{ name: "Ollama (local)", port: 11434 }] },
        { id: "melmbox", label: "Melmbox", hostname: "192.168.30.50", role: "inference-server",
          services: [
            { name: "Ollama", port: 11434 },
            { name: "Qdrant", port: 6333 },
            { name: "Crawl4AI", port: 11235 },
          ] },
      ],
    });
  }

  it("no-ops when hosts.json is non-empty", () => {
    const hosts = createHostStore(hostsPath);
    hosts.upsert({
      id: "preexisting", label: "X", hostname: "x", createdAt: "1", services: [],
    });
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath);
    expect(hosts.list()).toHaveLength(1);
    expect(hosts.list()[0]!.id).toBe("preexisting");
    expect(existsSync(legacyPath)).toBe(true); // not renamed
  });

  it("no-ops when network-hosts.json doesn't exist", () => {
    const hosts = createHostStore(hostsPath);
    migrateNetworkHosts(hosts, legacyPath);
    expect(hosts.list()).toHaveLength(0);
  });

  it("translates legacy registry: host_local + melmbox (bare ids)", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    const ids = hosts.list().map((h) => h.id).sort();
    expect(ids).toEqual(["host_local", "melmbox"]);
    const melmbox = hosts.get("melmbox")!;
    expect(melmbox.hostname).toBe("192.168.30.50");
    expect(melmbox.role).toBe("inference-server");
    expect(melmbox.services.map((s) => s.providerId).sort()).toEqual(["crawl4ai", "ollama", "qdrant"]);
    expect(melmbox.services.map((s) => s.displayName).sort()).toEqual(["Crawl4AI", "Ollama", "Qdrant"]);
    expect(melmbox.bootstrappedFromEnv).toBe(false);
  });

  it("renames network-hosts.json to network-hosts.legacy.json after success", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    expect(existsSync(legacyPath)).toBe(false);
    expect(existsSync(legacyPath.replace(/\.json$/, ".legacy.json"))).toBe(true);
  });

  it("preserves services with unknown names via synthetic providerIds", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, JSON.stringify({
      hosts: [{ id: "raidbox", label: "Raidbox", hostname: "192.168.20.2", role: "appliance",
        services: [
          { name: "Gitea", port: 3032, healthPath: "/api/v1/version", apiSpecPath: "/swagger.v1.json", apiLabel: "Gitea REST API" },
          { name: "SearXNG MCP", port: 3000, protocol: "mcp-streamable-http", healthPath: "/mcp" },
        ] }],
    }));
    migrateNetworkHosts(hosts, legacyPath, () => "1");
    const raidbox = hosts.get("raidbox");
    expect(raidbox).toBeDefined();
    expect(raidbox!.services).toHaveLength(2);
    const gitea = raidbox!.services.find((s) => s.displayName === "Gitea")!;
    expect(gitea.providerId).toBe("diagnostic:gitea");
    expect(gitea.apiSpecPath).toBe("/swagger.v1.json");
    expect(gitea.apiLabel).toBe("Gitea REST API");
    const searxng = raidbox!.services.find((s) => s.displayName === "SearXNG MCP")!;
    expect(searxng.providerId).toBe("diagnostic:searxng-mcp");
    expect(searxng.protocol).toBe("mcp-streamable-http");
  });
});
