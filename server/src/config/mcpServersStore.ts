/**
 * MCP server config store — merge base config + user overrides.
 *
 * Layer precedence (highest wins):
 *   1. Env-var overrides  (CRAWL4AI_MCP_URL, AIRIS_MCP_URL, etc.)
 *   2. User override file  (mcp-servers.override.json — persisted, never committed)
 *   3. Base config         (mcp-servers.json — ships with repo)
 *   4. Hardcoded defaults  (DEFAULT_MCP_SERVERS_BUILTIN — fallback if JSON absent)
 *
 * Override file format: an array of McpServerConfig (partial patches allowed).
 * A server with the same `name` as a base entry overrides it; a server with a
 * new `name` is added as a custom entry.
 */

import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

import type { McpServerConfig } from "../services/mcp/mcpClient.js";
import { getCapabilitiesRuntime } from "../bootstrap/initCapabilities.js";
import { loadJson, saveJson } from "../utils/jsonFileStore.js";

/** Resolve a hostname from the capabilities runtime by host id; return "" when
 *  the runtime is dormant or the host isn't registered. Post-Phase-G there is
 *  no hardcoded IP fallback — operators must define the host in hosts.json
 *  (or set the corresponding *_MCP_URL env var) for the entry to be usable. */
function resolveHostname(id: string): string {
  try {
    return getCapabilitiesRuntime().hosts.get(id)?.hostname ?? "";
  } catch {
    return "";
  }
}

function resolveMelmboxHostname(): string {
  return resolveHostname("melmbox");
}

function resolveRaidboxHostname(): string {
  return resolveHostname("raidbox");
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOME = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

const BASE_DATA_PATH = join(__dirname, "../../data/mcp-servers.json");
const OVERRIDE_DATA_PATH = join(__dirname, "../../data/mcp-servers.override.json");

// ---------------------------------------------------------------------------
// Interpolation
// ---------------------------------------------------------------------------

function interpolate(value: unknown, vars: Record<string, string>): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{(\w+)\}/g, (_, k) => vars[k] ?? `$\{${k}\}`);
  }
  if (Array.isArray(value)) {
    return value.map((v) => interpolate(v, vars));
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = interpolate(v, vars);
    }
    return result;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Env-var overrides (highest precedence)
// ---------------------------------------------------------------------------

function applyEnvOverrides(servers: McpServerConfig[]): McpServerConfig[] {
  return servers.map((server) => {
    const overrides: Partial<McpServerConfig> = {};

    if (server.name === "crawl4ai" && process.env.CRAWL4AI_MCP_URL) {
      overrides.url = process.env.CRAWL4AI_MCP_URL;
    }
    if (server.name === "airis" && process.env.AIRIS_MCP_URL) {
      overrides.url = process.env.AIRIS_MCP_URL;
    }
    if (server.name === "searxng" && process.env.SEARXNG_MCP_URL) {
      overrides.url = process.env.SEARXNG_MCP_URL;
    }
    if (server.name === "metube" && process.env.METUBE_MCP_PACKAGE) {
      overrides.args = ["--from", process.env.METUBE_MCP_PACKAGE, "metube-mcp"];
    }

    return Object.keys(overrides).length > 0
      ? { ...server, ...overrides }
      : server;
  });
}

// ---------------------------------------------------------------------------
// Base defaults (fallback)
// ---------------------------------------------------------------------------

// Built-in fallback used when data/mcp-servers.json is absent. Hostnames are
// resolved per-call so a capability binding flip propagates to the URLs on the
// next cache flush. Resolvers return the registry constants when the
// capabilities runtime is dormant, preserving pre-Phase-F behavior.
function defaultMcpServersBuiltin(): McpServerConfig[] {
  const melmbox = resolveMelmboxHostname();
  const raidbox = resolveRaidboxHostname();
  return [
    {
      name: "crawl4ai",
      transport: "sse",
      url: `http://${melmbox}:11235/mcp/sse`,
      enabled: true,
      autoReconnect: true,
      maxReconnectAttempts: 3,
    },
    {
      name: "airis",
      transport: "sse",
      url: `http://${melmbox}:9400/sse`,
      enabled: true,
      autoReconnect: true,
      maxReconnectAttempts: 5,
    },
    {
      name: "searxng",
      transport: "streamable-http",
      url: `http://${raidbox}:3000/mcp`,
      enabled: true,
      autoReconnect: true,
      maxReconnectAttempts: 3,
    },
    {
      name: "metube",
      transport: "stdio",
      command: "uvx",
      args: ["--from", `${HOME}/metube-mcp`, "metube-mcp"],
      env: { METUBE_URL: `http://${melmbox}:8081` },
      enabled: true,
      autoReconnect: true,
      maxReconnectAttempts: 3,
    },
  ];
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

type ServerEntry = McpServerConfig & { _source: "builtin" | "base" | "override" };

function deepMerge(base: McpServerConfig, patch: Partial<McpServerConfig>): McpServerConfig {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "env" && typeof value === "object" && value !== null) {
      result[key] = { ...(base.env as Record<string, string> ?? {}), ...(value as Record<string, string>) };
    } else {
      result[key] = value;
    }
  }
  return result as unknown as McpServerConfig;
}

function mergeServers(
  base: McpServerConfig[],
  overrides: McpServerConfig[],
  baseSource: "builtin" | "base",
): ServerEntry[] {
  const overrideMap = new Map(overrides.map((o) => [o.name, o]));

  const entries: ServerEntry[] = [];

  for (const baseEntry of base) {
    const override = overrideMap.get(baseEntry.name);
    if (override) {
      overrideMap.delete(baseEntry.name);
      entries.push({ ...deepMerge(baseEntry, override), _source: "override" });
    } else {
      entries.push({ ...baseEntry, _source: baseSource });
    }
  }

  for (const override of overrideMap.values()) {
    entries.push({ ...override, _source: "override" });
  }

  return entries;
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

const ENABLED_BY_DEFAULT = new Set(
  (process.env.MCP_ENABLED_SERVERS ?? "crawl4ai,airis,searxng,metube").split(","),
);

function buildInterpolationVars(): Record<string, string> {
  return {
    MELMBOX_HOST: resolveMelmboxHostname(),
    RAIDBOX_HOST: resolveRaidboxHostname(),
    HOME,
  };
}

function loadBaseServers(): { servers: McpServerConfig[]; source: "builtin" | "base" } {
  if (!existsSync(BASE_DATA_PATH)) {
    return { servers: defaultMcpServersBuiltin(), source: "builtin" };
  }
  try {
    const raw = readFileSync(BASE_DATA_PATH, "utf-8");
    const { servers } = JSON.parse(raw) as { servers: McpServerConfig[] };
    const interpolated = interpolate(servers, buildInterpolationVars());
    return { servers: applyEnvOverrides(interpolated as McpServerConfig[]), source: "base" };
  } catch (err) {
    console.warn(`[mcpServers] Failed to load ${BASE_DATA_PATH}: ${err}`);
    return { servers: defaultMcpServersBuiltin(), source: "builtin" };
  }
}

function loadOverrides(): McpServerConfig[] {
  return loadJson<McpServerConfig[]>(OVERRIDE_DATA_PATH, []);
}

/** Filter out entries whose URL has an empty hostname (e.g. `http://:11235/…`),
 *  which happens when the corresponding host isn't registered in the
 *  capabilities runtime. Logs once per affected entry so operators see
 *  exactly why a server isn't appearing. */
function dropUnresolvedHostUrls(entries: ServerEntry[]): ServerEntry[] {
  return entries.filter((e) => {
    if (!e.url) return true;
    if (/^https?:\/\/(?::|\/)/.test(e.url)) {
      console.warn(
        `[mcpServers] dropping ${e.name}: host not registered (url="${e.url}"). ` +
        `Add the host to hosts.json or set the corresponding *_MCP_URL env var.`,
      );
      return false;
    }
    return true;
  });
}

let _cachedMerged: ServerEntry[] | null = null;

function loadMerged(): ServerEntry[] {
  if (_cachedMerged) return _cachedMerged;
  const { servers: base, source: baseSource } = loadBaseServers();
  const overrides = loadOverrides();
  _cachedMerged = dropUnresolvedHostUrls(mergeServers(base, overrides, baseSource));
  return _cachedMerged;
}

function invalidateCache(): void {
  _cachedMerged = null;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface McpServerEntry extends McpServerConfig {
  _source: "builtin" | "base" | "override";
}

/** All servers after merging base + overrides + env. Filterable by enabled-at-startup. */
export function getMcpServers(): ServerEntry[] {
  const all = loadMerged();
  return all.filter((s) => ENABLED_BY_DEFAULT.has(s.name));
}

/** Full merged list (including servers disabled via MCP_ENABLED_SERVERS). */
export function getAllMcpServerEntries(): ServerEntry[] {
  return loadMerged();
}

/** Persist a complete server override (add or replace by name). */
export function upsertServerOverride(server: McpServerConfig): void {
  const overrides = loadOverrides();
  const idx = overrides.findIndex((o) => o.name === server.name);
  if (idx >= 0) {
    overrides[idx] = server;
  } else {
    overrides.push(server);
  }
  saveJson(OVERRIDE_DATA_PATH, overrides);
  invalidateCache();
}

/** Partially update an existing server override.
 *
 * Patch semantics: `undefined` leaves the existing value alone; `null`
 * DELETES the key (collapsing the field back to its config-default or, for
 * `trustAnnotations`, the transport-derived default in `effectiveTrust()`).
 * Any other value replaces the existing one.
 */
export function patchServerOverride(
  name: string,
  patch: Partial<{ [K in keyof McpServerConfig]: McpServerConfig[K] | null }>,
): boolean {
  const overrides = loadOverrides();
  const idx = overrides.findIndex((o) => o.name === name);
  if (idx < 0) return false;
  const next: Record<string, unknown> = { ...overrides[idx] };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  overrides[idx] = next as unknown as (typeof overrides)[number];
  saveJson(OVERRIDE_DATA_PATH, overrides);
  invalidateCache();
  return true;
}

/** Remove a server override (restores base config). Returns true if found. */
export function removeServerOverride(name: string): boolean {
  const overrides = loadOverrides();
  const idx = overrides.findIndex((o) => o.name === name);
  if (idx < 0) return false;
  overrides.splice(idx, 1);
  saveJson(OVERRIDE_DATA_PATH, overrides);
  invalidateCache();
  return true;
}

/** Whether a server entry came from the hardcoded fallback (not from base JSON or override). */
export function isBuiltIn(entry: McpServerEntry): boolean {
  return entry._source === "builtin";
}

/** Whether a server entry came from user override. */
export function isOverridden(entry: McpServerEntry): boolean {
  return entry._source === "override";
}

/** Test-only: force cache rebuild on the next read. Lets tests observe
 *  hostname changes that landed via _setCapabilitiesRuntimeForTesting() after
 *  module load (when the eager DEFAULT_MCP_SERVERS warmed the cache). */
export function _invalidateMcpServersCacheForTesting(): void {
  invalidateCache();
}
