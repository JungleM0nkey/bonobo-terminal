/**
 * Unit tests for the CLI-as-Tool-Layer service.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import {
  _parseProfilesList,
  _SPEC_PROBE_PATHS,
  getCliToolContext,
  suggestProfiles,
  discoverOpenApiSpec,
  getAccessLevel,
  setAccessLevel,
  removeAccessLevel,
  listAccessLevels,
  setActiveProfile,
  getActiveProfile,
  isOcliReadOnlyActive,
  shouldInjectCliContext,
} from "../../../services/tools/cliToolLayer.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";

const MELMBOX_HOST_FIXTURE = "192.168.30.50";
const RAIDBOX_HOST_FIXTURE = "192.168.20.2";

// ---------------------------------------------------------------------------
// Cleanup helper for profile-access.json
// ---------------------------------------------------------------------------

const PROFILE_ACCESS_PATH = join(import.meta.dir, "../../data/profile-access.json");

function cleanupAccessLevels(): void {
  try {
    if (existsSync(PROFILE_ACCESS_PATH)) {
      unlinkSync(PROFILE_ACCESS_PATH);
    }
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// parseProfilesList
// ---------------------------------------------------------------------------

describe("parseProfilesList", () => {
  it("parses typical ocli output", () => {
    const output = [
      "Name     API Base URL                       Auth",
      "------   --------------------------------   ------",
      "gitea    https://gitea.example.com/api/v1   bearer",
      "github   https://api.github.com             bearer",
    ].join("\n");

    const profiles = _parseProfilesList(output);
    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toEqual({
      name: "gitea",
      apiBaseUrl: "https://gitea.example.com/api/v1",
      authType: "bearer",
    });
    expect(profiles[1]).toEqual({
      name: "github",
      apiBaseUrl: "https://api.github.com",
      authType: "bearer",
    });
  });

  it("handles empty output", () => {
    expect(_parseProfilesList("")).toEqual([]);
    expect(_parseProfilesList("\n\n")).toEqual([]);
  });

  it("handles output with no profiles (header only)", () => {
    const output = [
      "Name     API Base URL   Auth",
      "------   -------------- ------",
    ].join("\n");
    expect(_parseProfilesList(output)).toEqual([]);
  });

  it("handles profile without auth type", () => {
    const output = "local  http://localhost:8080";
    const profiles = _parseProfilesList(output);
    expect(profiles).toHaveLength(1);
    expect(profiles[0].name).toBe("local");
    expect(profiles[0].apiBaseUrl).toBe("http://localhost:8080");
    expect(profiles[0].authType).toBeUndefined();
  });

  it("parses name-only format (ocli v0.1.7+)", () => {
    const output = "gitea\ngithub\nmy-api_v2";
    const profiles = _parseProfilesList(output);
    expect(profiles).toHaveLength(3);
    expect(profiles[0]).toEqual({ name: "gitea", apiBaseUrl: "" });
    expect(profiles[1]).toEqual({ name: "github", apiBaseUrl: "" });
    expect(profiles[2]).toEqual({ name: "my-api_v2", apiBaseUrl: "" });
  });

  it("skips non-profile lines in name-only format", () => {
    const output = "Available profiles:\ngitea\n";
    const profiles = _parseProfilesList(output);
    // "Available profiles:" has spaces — not a valid profile name
    expect(profiles).toHaveLength(1);
    expect(profiles[0].name).toBe("gitea");
  });
});

// ---------------------------------------------------------------------------
// getCliToolContext
// ---------------------------------------------------------------------------

describe("getCliToolContext", () => {
  it("returns a string (empty if no profiles/sources, non-empty if MCP sources exist)", () => {
    const ctx = getCliToolContext();
    expect(typeof ctx).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// Profile access levels (Phase 3)
// ---------------------------------------------------------------------------

describe("profile access levels", () => {
  afterEach(cleanupAccessLevels);

  it("defaults to read-write for unknown profiles", () => {
    expect(getAccessLevel("unknown-profile")).toBe("read-write");
  });

  it("stores and retrieves access levels", () => {
    setAccessLevel("gitea-ro", "read-only");
    expect(getAccessLevel("gitea-ro")).toBe("read-only");

    setAccessLevel("gitea-rw", "read-write");
    expect(getAccessLevel("gitea-rw")).toBe("read-write");
  });

  it("removes access levels", () => {
    setAccessLevel("test-profile", "read-only");
    expect(getAccessLevel("test-profile")).toBe("read-only");

    removeAccessLevel("test-profile");
    expect(getAccessLevel("test-profile")).toBe("read-write"); // back to default
  });

  it("lists all access levels", () => {
    setAccessLevel("a", "read-only");
    setAccessLevel("b", "read-write");

    const levels = listAccessLevels();
    expect(levels["a"]).toBe("read-only");
    expect(levels["b"]).toBe("read-write");
  });

  it("overwrites existing access level", () => {
    setAccessLevel("test", "read-only");
    expect(getAccessLevel("test")).toBe("read-only");

    setAccessLevel("test", "read-write");
    expect(getAccessLevel("test")).toBe("read-write");
  });
});

// ---------------------------------------------------------------------------
// Active profile tracking (Phase 3)
// ---------------------------------------------------------------------------

describe("active profile tracking", () => {
  afterEach(() => {
    setActiveProfile("__none__");
    cleanupAccessLevels();
  });

  it("returns null when no active profile is set", () => {
    setActiveProfile("__none__");
    // isOcliReadOnlyActive returns false when profile doesn't match
    expect(isOcliReadOnlyActive()).toBe(false);
  });

  it("tracks the active profile", () => {
    setActiveProfile("gitea");
    expect(getActiveProfile()).toBe("gitea");
  });

  it("reports read-only when active profile is read-only", () => {
    setAccessLevel("gitea-ro", "read-only");
    setActiveProfile("gitea-ro");
    expect(isOcliReadOnlyActive()).toBe(true);
  });

  it("reports false when active profile is read-write", () => {
    setAccessLevel("gitea-rw", "read-write");
    setActiveProfile("gitea-rw");
    expect(isOcliReadOnlyActive()).toBe(false);
  });

  it("reports false when active profile has no explicit access level", () => {
    setActiveProfile("unknown");
    expect(isOcliReadOnlyActive()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// OpenAPI spec auto-discovery (Phase 3)
// ---------------------------------------------------------------------------

describe("discoverOpenApiSpec", () => {
  it("has a comprehensive list of probe paths", () => {
    expect(_SPEC_PROBE_PATHS.length).toBeGreaterThanOrEqual(5);
    expect(_SPEC_PROBE_PATHS).toContain("/openapi.json");
    expect(_SPEC_PROBE_PATHS).toContain("/swagger.json");
    expect(_SPEC_PROBE_PATHS).toContain("/api/v1/swagger.json");
  });

  it("returns null for localhost with no server", async () => {
    // Port 1 is almost certainly not serving an OpenAPI spec
    const result = await discoverOpenApiSpec("http://127.0.0.1:1");
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Profile suggestions from network topology (Phase 3)
// ---------------------------------------------------------------------------

describe("suggestProfiles", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cli-tool-layer-"));
    const hosts = createHostStore(join(dir, "hosts.json"));
    const history = createBindingHistory(join(dir, "history.json"));
    const bindings = createBindingStore({
      bindingsPath: join(dir, "bindings.json"),
      history,
    });
    hosts.upsert({
      id: "melmbox",
      label: "Melmbox",
      hostname: MELMBOX_HOST_FIXTURE,
      createdAt: "1",
      services: [
        { providerId: "meilisearch", port: 7700, enabled: true, auth: null,
          displayName: "Meilisearch", healthPath: "/health",
          apiSpecPath: "/openapi.json", apiLabel: "Meilisearch Search API" },
        { providerId: "crawl4ai", port: 11235, enabled: true, auth: null,
          displayName: "Crawl4AI", healthPath: "/health" },
      ],
    });
    hosts.upsert({
      id: "raidbox",
      label: "Raidbox",
      hostname: RAIDBOX_HOST_FIXTURE,
      createdAt: "1",
      services: [
        { providerId: "diagnostic:gitea", port: 3032, enabled: true, auth: null,
          displayName: "Gitea", healthPath: "/api/v1/version",
          apiSpecPath: "/swagger.v1.json", apiLabel: "Gitea REST API" },
      ],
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

  it("returns suggestions for services with apiSpecPath", () => {
    const suggestions = suggestProfiles();
    const meilisearch = suggestions.find((s) => s.label === "Meilisearch Search API");
    expect(meilisearch).toBeDefined();
    if (meilisearch) {
      expect(meilisearch.specUrl).toContain("/openapi.json");
      expect(meilisearch.hostname).toBe(MELMBOX_HOST_FIXTURE);
    }

    const gitea = suggestions.find((s) => s.label === "Gitea REST API");
    expect(gitea).toBeDefined();
    if (gitea) {
      expect(gitea.specUrl).toContain("/swagger.v1.json");
      expect(gitea.hostname).toBe(RAIDBOX_HOST_FIXTURE);
    }
  });

  it("excludes services without apiSpecPath", () => {
    const suggestions = suggestProfiles();
    const crawl4ai = suggestions.find((s) => s.label === "Crawl4AI");
    expect(crawl4ai).toBeUndefined();
  });

  it("returns name derived from service displayName", () => {
    const suggestions = suggestProfiles();
    for (const s of suggestions) {
      expect(s.name).toMatch(/^[a-z0-9-]+$/);
    }
  });
});

// ---------------------------------------------------------------------------
// shouldInjectCliContext
// ---------------------------------------------------------------------------

describe("shouldInjectCliContext", () => {
  it("matches API-related keywords", () => {
    expect(shouldInjectCliContext("Use the gitea API to list repos")).toBe(true);
    expect(shouldInjectCliContext("Call the ocli tool")).toBe(true);
    expect(shouldInjectCliContext("Set up mcp2cli for crawl4ai")).toBe(true);
    expect(shouldInjectCliContext("What swagger endpoints exist?")).toBe(true);
    expect(shouldInjectCliContext("Configure the openapi spec")).toBe(true);
    expect(shouldInjectCliContext("Check the rest api status")).toBe(true);
    expect(shouldInjectCliContext("Switch to the bearer profile")).toBe(true);
    expect(shouldInjectCliContext("Query the meilisearch index")).toBe(true);
    expect(shouldInjectCliContext("Create a webhook for notifications")).toBe(true);
    expect(shouldInjectCliContext("Check crawl4ai status")).toBe(true);
  });

  it("is case insensitive", () => {
    expect(shouldInjectCliContext("GITEA repos")).toBe(true);
    expect(shouldInjectCliContext("Swagger UI")).toBe(true);
    expect(shouldInjectCliContext("REST API docs")).toBe(true);
  });

  it("rejects non-API messages", () => {
    expect(shouldInjectCliContext("What is the weather?")).toBe(false);
    expect(shouldInjectCliContext("Help me write a function")).toBe(false);
    expect(shouldInjectCliContext("Explain Docker")).toBe(false);
    expect(shouldInjectCliContext("What's 2 + 2?")).toBe(false);
    expect(shouldInjectCliContext("List files in /home")).toBe(false);
    expect(shouldInjectCliContext("Show me the git log")).toBe(false);
  });

  it("handles empty string", () => {
    expect(shouldInjectCliContext("")).toBe(false);
  });

  it("matches qdrant keyword", () => {
    expect(shouldInjectCliContext("Query the qdrant collection")).toBe(true);
    expect(shouldInjectCliContext("Check Qdrant health")).toBe(true);
  });
});
