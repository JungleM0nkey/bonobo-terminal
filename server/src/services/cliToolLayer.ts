/**
 * CLI-as-Tool-Layer service.
 *
 * Manages openapi-to-cli (ocli) profiles and mcp2cli sources, providing
 * the LLM agent with on-demand API/MCP access through exec_command.
 * No new tools needed — the agent discovers and executes via shell.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { NETWORK_HOSTS } from "../config/networkRegistry.js";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { findBinaryInPath } from "../utils/findBinary.js";
import { buildCliSystemPromptSection } from "./cliPromptBuilder.js";

const log = createLogger("cli-layer");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AccessLevel = "read-only" | "read-write";

export interface OcliProfile {
  name: string;
  apiBaseUrl: string;
  specUrl?: string;
  authType?: "bearer" | "basic";
}

export interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

export interface ProfileSuggestion {
  name: string;
  hostId: string;
  hostname: string;
  baseUrl: string;
  specUrl: string;
  label: string;
  /** Whether this service was reachable when suggestions were generated. */
  reachable?: boolean;
}

export interface CliToolLayerStatus {
  ocli: { installed: boolean; profiles: OcliProfile[] };
  mcp2cli: { installed: boolean; sources: Mcp2cliSource[] };
}

// ---------------------------------------------------------------------------
// Config paths
// ---------------------------------------------------------------------------

const MCP2CLI_SOURCES_PATH = join(SERVER_DATA_DIR, "mcp2cli-sources.json");

const PROFILE_ACCESS_PATH = join(SERVER_DATA_DIR, "profile-access.json");

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  ocliInstalled: false,
  mcp2cliInstalled: false,
  cachedProfiles: [] as OcliProfile[],
  activeProfileName: null as string | null,
};

// ---------------------------------------------------------------------------
// TTL caches for loadSources / loadAccessLevels
// ---------------------------------------------------------------------------

let _sourcesCache: { data: Mcp2cliSource[]; ts: number } | null = null;
let _accessCache: { data: Record<string, AccessLevel>; ts: number } | null = null;
const CACHE_TTL_MS = 30_000;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function commandExists(cmd: string): Promise<boolean> {
  return (await findBinaryInPath([cmd])) !== null;
}

function ensureDataDir(): void {
  if (!existsSync(SERVER_DATA_DIR)) {
    mkdirSync(SERVER_DATA_DIR, { recursive: true });
  }
}

/** Parse `ocli profiles list` output into profile objects.
 *  Handles two formats:
 *  - Multi-column: "gitea  https://gitea.example.com/api/v1  bearer"
 *  - Name-only (v0.1.7+): "gitea"
 */
function parseProfilesList(output: string): OcliProfile[] {
  const profiles: OcliProfile[] = [];
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("Name") || trimmed.startsWith("-")) {
      continue;
    }
    const parts = trimmed.split(/\s{2,}/);
    if (parts.length >= 2) {
      // Multi-column format: name, apiBaseUrl, [authType]
      profiles.push({
        name: parts[0],
        apiBaseUrl: parts[1],
        authType: (parts[2] as OcliProfile["authType"]) ?? undefined,
      });
    } else if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
      // Name-only format (ocli v0.1.7): just the profile name
      profiles.push({ name: trimmed, apiBaseUrl: "" });
    }
  }
  return profiles;
}

// ---------------------------------------------------------------------------
// Profile access level overlay
// ---------------------------------------------------------------------------

function loadAccessLevels(): Record<string, AccessLevel> {
  if (_accessCache && Date.now() - _accessCache.ts < CACHE_TTL_MS) return _accessCache.data;
  try {
    if (existsSync(PROFILE_ACCESS_PATH)) {
      const raw = JSON.parse(readFileSync(PROFILE_ACCESS_PATH, "utf-8"));
      const data: Record<string, AccessLevel> = {};
      for (const [key, val] of Object.entries(raw)) {
        if (typeof val === "string") {
          data[key] = val as AccessLevel;
        } else if (val && typeof val === "object" && "access" in val) {
          data[key] = (val as AccessLevelEntry).access;
        }
      }
      _accessCache = { data, ts: Date.now() };
      return data;
    }
  } catch (err) {
    log.warn(`Failed to load access levels from ${PROFILE_ACCESS_PATH}: ${getErrorMessage(err)}`);
  }
  const empty: Record<string, AccessLevel> = {};
  _accessCache = { data: empty, ts: Date.now() };
  return empty;
}

function saveAccessLevels(levels: Record<string, AccessLevel>): void {
  ensureDataDir();
  writeFileSync(PROFILE_ACCESS_PATH, JSON.stringify(levels, null, 2));
  _accessCache = null; // invalidate cache after write
}

export function getAccessLevel(profileName: string): AccessLevel {
  const levels = loadAccessLevels();
  return levels[profileName] ?? "read-write";
}

export function setAccessLevel(profileName: string, level: AccessLevel): void {
  const levels = loadAccessLevels();
  levels[profileName] = level;
  saveAccessLevels(levels);
}

export function removeAccessLevel(profileName: string): void {
  const levels = loadAccessLevels();
  delete levels[profileName];
  saveAccessLevels(levels);
}

export function listAccessLevels(): Record<string, AccessLevel> {
  return loadAccessLevels();
}

/** Extended access level entry supporting auto-provisioned marker. */
interface AccessLevelEntry {
  access: AccessLevel;
  autoProvisioned?: boolean;
}

/**
 * Load raw access levels (preserves object format for auto-provisioned markers).
 */
function loadAccessLevelsRaw(): Record<string, string | AccessLevelEntry> {
  try {
    if (existsSync(PROFILE_ACCESS_PATH)) {
      return JSON.parse(readFileSync(PROFILE_ACCESS_PATH, "utf-8"));
    }
  } catch { /* ignore */ }
  return {};
}

function saveAccessLevelsRaw(data: Record<string, string | AccessLevelEntry>): void {
  ensureDataDir();
  writeFileSync(PROFILE_ACCESS_PATH, JSON.stringify(data, null, 2));
  _accessCache = null;
}

function getAutoProvisionedNames(): string[] {
  const raw = loadAccessLevelsRaw();
  return Object.entries(raw)
    .filter(([, val]) => typeof val === "object" && val !== null && "autoProvisioned" in val && (val as AccessLevelEntry).autoProvisioned === true)
    .map(([key]) => key);
}

// ---------------------------------------------------------------------------
// Active profile tracking
// ---------------------------------------------------------------------------

/** Set the tracked active profile name. Called after `ocli use <name>`. */
export function setActiveProfile(name: string): void {
  state.activeProfileName = name;
}

/** Get the currently tracked active profile name (may be null). */
export function getActiveProfile(): string | null {
  return state.activeProfileName;
}

/**
 * Check if the currently active ocli profile is read-only.
 * Used by commandRisk.ts to auto-approve ocli API commands.
 */
export function isOcliReadOnlyActive(): boolean {
  if (!state.activeProfileName) return false;
  return getAccessLevel(state.activeProfileName) === "read-only";
}

// ---------------------------------------------------------------------------
// OpenAPI spec auto-discovery
// ---------------------------------------------------------------------------

/** Common OpenAPI/Swagger spec paths to probe. */
const SPEC_PROBE_PATHS = [
  "/openapi.json",
  "/swagger.json",
  "/swagger.v1.json",
  "/api/swagger.json",
  "/api/v1/swagger.json",
  "/api/v2/swagger.json",
  "/v1/openapi.json",
  "/v2/openapi.json",
  "/api-docs",
  "/api/openapi.json",
  "/docs/openapi.json",
  "/.well-known/openapi.json",
];

const SPEC_PROBE_TIMEOUT_MS = 5000;

/**
 * Auto-discover an OpenAPI/Swagger spec URL from a base URL.
 * Probes common paths and returns the first valid one, or null.
 */
export async function discoverOpenApiSpec(baseUrl: string): Promise<string | null> {
  // Normalize: remove trailing slash
  const base = baseUrl.replace(/\/+$/, "");

  // Probe all paths in parallel with a timeout
  const results = await Promise.allSettled(
    SPEC_PROBE_PATHS.map(async (path) => {
      const url = `${base}${path}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(SPEC_PROBE_TIMEOUT_MS),
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      const text = await res.text();
      // Quick validation: must contain "openapi" or "swagger" key
      if (text.includes('"openapi"') || text.includes('"swagger"')) {
        return url;
      }
      return null;
    }),
  );

  for (const r of results) {
    if (r.status === "fulfilled" && r.value) {
      return r.value;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Profile suggestions from network topology
// ---------------------------------------------------------------------------

/**
 * Generate profile suggestions by cross-referencing the network registry
 * with services that have known OpenAPI spec paths.
 * Excludes services that already have a matching ocli profile.
 */
export function suggestProfiles(): ProfileSuggestion[] {
  const existing = new Set(state.cachedProfiles.map((p) => p.name));
  const suggestions: ProfileSuggestion[] = [];

  for (const host of NETWORK_HOSTS) {
    if (host.id === "local") continue;

    for (const svc of host.services) {
      if (!svc.apiSpecPath) continue;

      const suggestedName = svc.name.toLowerCase().replace(/\s+/g, "-");
      if (existing.has(suggestedName)) continue;

      const baseUrl = `http://${host.hostname}:${svc.port}`;
      suggestions.push({
        name: suggestedName,
        hostId: host.id,
        hostname: host.hostname,
        baseUrl,
        specUrl: `${baseUrl}${svc.apiSpecPath}`,
        label: svc.apiLabel ?? svc.name,
      });
    }
  }

  return suggestions;
}

/**
 * Generate suggestions with live reachability probes.
 * Slower than suggestProfiles() but includes connectivity status.
 */
export async function suggestProfilesWithProbes(): Promise<ProfileSuggestion[]> {
  const suggestions = suggestProfiles();

  const probes = await Promise.allSettled(
    suggestions.map(async (s) => {
      try {
        const res = await fetch(s.specUrl, {
          signal: AbortSignal.timeout(SPEC_PROBE_TIMEOUT_MS),
        });
        return res.ok || res.status === 405;
      } catch {
        return false;
      }
    }),
  );

  return suggestions.map((s, i) => ({
    ...s,
    reachable: probes[i].status === "fulfilled" ? probes[i].value : false,
  }));
}

// ---------------------------------------------------------------------------
// Auto-provisioning
// ---------------------------------------------------------------------------

/**
 * Auto-provision ocli profiles for network services with apiSpecPath.
 * Health-gated: only provisions profiles for reachable services with valid specs.
 * Auto-provisioned profiles are read-only by default and cleaned up when unreachable.
 */
async function autoProvisionProfiles(): Promise<void> {
  if (!state.ocliInstalled) return;

  const existingBaseUrls = new Set(state.cachedProfiles.map((p) => p.apiBaseUrl));
  const existingNames = new Set(state.cachedProfiles.map((p) => p.name));
  const previousAutoProvisioned = getAutoProvisionedNames();
  const HEALTH_TIMEOUT_MS = 3000;

  const candidates: Array<{ name: string; baseUrl: string; specPath: string; healthPath: string }> = [];
  for (const host of NETWORK_HOSTS) {
    if (host.id === "local") continue;
    for (const svc of host.services) {
      if (!svc.apiSpecPath) continue;
      const baseUrl = `http://${host.hostname}:${svc.port}`;
      const profileName = `${host.id}-${svc.name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
      if (existingBaseUrls.has(baseUrl)) continue;
      if (existingNames.has(profileName)) continue;
      candidates.push({
        name: profileName,
        baseUrl,
        specPath: svc.apiSpecPath,
        healthPath: svc.healthPath ?? "/health",
      });
    }
  }

  const provisioned: string[] = [];
  const results = await Promise.allSettled(
    candidates.map(async (c) => {
      try {
        const healthRes = await fetch(`${c.baseUrl}${c.healthPath}`, {
          signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
        });
        if (!healthRes.ok && healthRes.status !== 405) return null;

        const specUrl = `${c.baseUrl}${c.specPath}`;
        const specRes = await fetch(specUrl, {
          signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
          headers: { Accept: "application/json" },
        });
        if (!specRes.ok) return null;
        const specText = await specRes.text();
        if (!specText.includes('"openapi"') && !specText.includes('"swagger"')) return null;

        const proc = Bun.spawn(
          ["ocli", "profiles", "add", c.name, "--api-base-url", c.baseUrl, "--openapi-spec", specUrl],
          { stdout: "pipe", stderr: "pipe" },
        );
        const exitCode = await proc.exited;
        if (exitCode !== 0) {
          const stderr = await new Response(proc.stderr).text();
          log.debug(`auto-provision failed for ${c.name} (exit ${exitCode}): ${stderr.trim()}`);
          return null;
        }

        const raw = loadAccessLevelsRaw();
        raw[c.name] = { access: "read-only", autoProvisioned: true };
        saveAccessLevelsRaw(raw);

        log.info(`auto-provisioned ocli profile: ${c.name} → ${c.baseUrl}`);
        return c.name;
      } catch (err) {
        log.debug(`auto-provision skip ${c.name}: ${getErrorMessage(err)}`);
        return null;
      }
    }),
  );

  for (const r of results) {
    if (r.status === "fulfilled" && r.value) provisioned.push(r.value);
  }

  // Stale cleanup: remove auto-provisioned entries whose profile no longer exists
  for (const name of previousAutoProvisioned) {
    if (provisioned.includes(name)) continue;
    if (existingNames.has(name)) continue;
    const raw = loadAccessLevelsRaw();
    delete raw[name];
    saveAccessLevelsRaw(raw);
    log.debug(`cleaned up stale auto-provisioned profile: ${name}`);
  }

  if (provisioned.length > 0) {
    await refreshProfiles();
    log.info(`auto-provisioned ${provisioned.length} ocli profile(s): ${provisioned.join(", ")}`);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Initialize the CLI tool layer. Detects installed binaries and loads
 * cached profiles. Fire-and-forget — safe to call with .catch().
 */
export async function init(): Promise<void> {
  const [hasOcli, hasMcp2cli] = await Promise.all([
    commandExists("ocli"),
    commandExists("mcp2cli"),
  ]);

  state.ocliInstalled = hasOcli;
  state.mcp2cliInstalled = hasMcp2cli;

  if (!hasOcli) {
    log.warn("ocli not found — install with: npm install -g openapi-to-cli");
  }
  if (!hasMcp2cli) {
    log.warn("mcp2cli not found — install with: pipx install mcp2cli");
  }

  if (hasOcli) {
    await refreshProfiles();
    await autoProvisionProfiles();
  }

  log.info(
    `init complete — ocli: ${hasOcli}, mcp2cli: ${hasMcp2cli}, profiles: ${state.cachedProfiles.length}`,
  );
}

/** Parse `ocli profiles show <name>` output into key-value pairs. */
function parseProfileShow(output: string): { apiBaseUrl?: string; authType?: OcliProfile["authType"] } {
  const result: { apiBaseUrl?: string; authType?: OcliProfile["authType"] } = {};
  for (const line of output.split("\n")) {
    const [key, ...rest] = line.split(": ");
    const value = rest.join(": ").trim();
    if (key?.trim() === "api_base_url" && value) {
      result.apiBaseUrl = value;
    }
    if (key?.trim() === "api_bearer_token" && value) {
      result.authType = "bearer";
    }
    if (key?.trim() === "api_basic_auth" && value) {
      result.authType = "basic";
    }
  }
  return result;
}

/** Refresh the cached profile list by running `ocli profiles list`. */
export async function refreshProfiles(): Promise<void> {
  // Invalidate TTL caches on explicit refresh
  _sourcesCache = null;
  _accessCache = null;

  if (!state.ocliInstalled) {
    state.cachedProfiles = [];
    return;
  }

  try {
    const proc = Bun.spawn(["ocli", "profiles", "list"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = await new Response(proc.stdout).text();
    await proc.exited;
    state.cachedProfiles = parseProfilesList(output);

    // Enrich name-only profiles with details from `ocli profiles show`
    const needsEnrichment = state.cachedProfiles.filter((p) => !p.apiBaseUrl);
    if (needsEnrichment.length > 0) {
      await Promise.all(
        needsEnrichment.map(async (profile) => {
          try {
            const showProc = Bun.spawn(["ocli", "profiles", "show", profile.name], {
              stdout: "pipe",
              stderr: "pipe",
            });
            const showOutput = await new Response(showProc.stdout).text();
            await showProc.exited;
            const details = parseProfileShow(showOutput);
            if (details.apiBaseUrl) profile.apiBaseUrl = details.apiBaseUrl;
            if (details.authType) profile.authType = details.authType;
          } catch (err) {
            log.debug(`Failed to enrich profile ${profile.name}: ${getErrorMessage(err)}`);
          }
        }),
      );
    }
  } catch (err) {
    log.warn(`Failed to list ocli profiles: ${err}`);
    state.cachedProfiles = [];
  }
}

/** Get cached ocli profiles. */
export function listProfiles(): OcliProfile[] {
  return state.cachedProfiles;
}

/** Add an ocli profile by running `ocli profiles add`. */
export async function addProfile(
  name: string,
  opts: {
    apiBaseUrl: string;
    specUrl: string;
    bearerToken?: string;
    basicAuth?: string;
    accessLevel?: AccessLevel;
  },
): Promise<void> {
  const args = [
    "ocli", "profiles", "add", name,
    "--api-base-url", opts.apiBaseUrl,
    "--openapi-spec", opts.specUrl,
  ];
  if (opts.bearerToken) {
    args.push("--api-bearer-token", opts.bearerToken);
  }
  if (opts.basicAuth) {
    args.push("--api-basic-auth", opts.basicAuth);
  }

  const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const code = await proc.exited;
  if (code !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`ocli profiles add failed (exit ${code}): ${stderr}`);
  }

  // Store access level if specified
  if (opts.accessLevel) {
    setAccessLevel(name, opts.accessLevel);
  }

  await refreshProfiles();
}

/** Remove an ocli profile. */
export async function removeProfile(name: string): Promise<void> {
  const proc = Bun.spawn(["ocli", "profiles", "remove", name], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  if (code !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`ocli profiles remove failed (exit ${code}): ${stderr}`);
  }

  removeAccessLevel(name);
  await refreshProfiles();
}

// ---------------------------------------------------------------------------
// mcp2cli source registry
// ---------------------------------------------------------------------------

function loadSources(): Mcp2cliSource[] {
  if (_sourcesCache && Date.now() - _sourcesCache.ts < CACHE_TTL_MS) return _sourcesCache.data;
  try {
    if (existsSync(MCP2CLI_SOURCES_PATH)) {
      const data = JSON.parse(readFileSync(MCP2CLI_SOURCES_PATH, "utf-8")) as Mcp2cliSource[];
      _sourcesCache = { data, ts: Date.now() };
      return data;
    }
  } catch (err) {
    log.warn(`Failed to load sources from ${MCP2CLI_SOURCES_PATH}: ${getErrorMessage(err)}`);
  }
  const empty: Mcp2cliSource[] = [];
  _sourcesCache = { data: empty, ts: Date.now() };
  return empty;
}

function saveSources(sources: Mcp2cliSource[]): void {
  ensureDataDir();
  writeFileSync(MCP2CLI_SOURCES_PATH, JSON.stringify(sources, null, 2));
  _sourcesCache = null; // invalidate cache after write
}

export function listSources(): Mcp2cliSource[] {
  return loadSources();
}

export function addSource(source: Mcp2cliSource): void {
  const sources = loadSources();
  const existing = sources.findIndex((s) => s.name === source.name);
  if (existing >= 0) {
    sources[existing] = source;
  } else {
    sources.push(source);
  }
  saveSources(sources);
}

export function removeSource(name: string): void {
  const sources = loadSources().filter((s) => s.name !== name);
  saveSources(sources);
}

// ---------------------------------------------------------------------------
// Keyword gate — skip CLI context injection for non-API messages
// ---------------------------------------------------------------------------

/** Keywords that indicate the user message is API/CLI-related. */
const CLI_CONTEXT_KEYWORDS =
  /\b(api|ocli|mcp2cli|gitea|swagger|openapi|rest\s*api|endpoint|profile|bearer|mcp\s*server|meilisearch|searxng|webhook|crawl4ai|qdrant)\b/i;

/**
 * Check if a user message warrants CLI tool context injection.
 * Returns false for generic messages (saves ~541 tokens).
 */
export function shouldInjectCliContext(message: string): boolean {
  return CLI_CONTEXT_KEYWORDS.test(message);
}

// ---------------------------------------------------------------------------
// Prompt context builder (delegates to cliPromptBuilder.ts)
// ---------------------------------------------------------------------------

/**
 * Build the CLI tool layer section for the system prompt.
 * Returns empty string when no profiles or sources are configured.
 */
export function getCliToolContext(discoverableCount?: number): string {
  return buildCliSystemPromptSection(
    state.cachedProfiles,
    loadSources(),
    loadAccessLevels(),
    discoverableCount,
  );
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export function status(): CliToolLayerStatus {
  return {
    ocli: { installed: state.ocliInstalled, profiles: state.cachedProfiles },
    mcp2cli: { installed: state.mcp2cliInstalled, sources: loadSources() },
  };
}

// For testing
export {
  parseProfilesList as _parseProfilesList,
  SPEC_PROBE_PATHS as _SPEC_PROBE_PATHS,
};
