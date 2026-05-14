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

  it("translates legacy registry: host_local + host_melmbox", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    const ids = hosts.list().map((h) => h.id).sort();
    expect(ids).toEqual(["host_local", "host_melmbox"]);
    const melmbox = hosts.get("host_melmbox")!;
    expect(melmbox.hostname).toBe("192.168.30.50");
    expect(melmbox.services.map((s) => s.providerId).sort()).toEqual(["crawl4ai", "ollama", "qdrant"]);
    expect(melmbox.bootstrappedFromEnv).toBe(false);
  });

  it("renames network-hosts.json to network-hosts.legacy.json after success", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, legacyContent());
    migrateNetworkHosts(hosts, legacyPath, () => "2026-05-14T00:00:00Z");
    expect(existsSync(legacyPath)).toBe(false);
    expect(existsSync(legacyPath.replace(/\.json$/, ".legacy.json"))).toBe(true);
  });

  it("skips services with unknown names", () => {
    const hosts = createHostStore(hostsPath);
    writeFileSync(legacyPath, JSON.stringify({
      hosts: [{ id: "raidbox", label: "Raidbox", hostname: "192.168.20.2", role: "appliance",
        services: [
          { name: "Gitea", port: 3032 },        // unknown — skipped
          { name: "SearXNG MCP", port: 3000 },   // unknown — skipped
        ] }],
    }));
    migrateNetworkHosts(hosts, legacyPath, () => "1");
    const raidbox = hosts.get("host_raidbox");
    expect(raidbox).toBeDefined();
    expect(raidbox!.services).toEqual([]); // all services skipped
  });
});
