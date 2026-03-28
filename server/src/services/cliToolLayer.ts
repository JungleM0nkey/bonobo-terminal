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
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { findBinaryInPath } from "../utils/findBinary.js";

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

const DATA_DIR = join(import.meta.dir, "../../data");

const MCP2CLI_SOURCES_PATH = join(DATA_DIR, "mcp2cli-sources.json");

const PROFILE_ACCESS_PATH = join(DATA_DIR, "profile-access.json");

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
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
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
      const data = JSON.parse(readFileSync(PROFILE_ACCESS_PATH, "utf-8"));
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
  /\b(api|ocli|mcp2cli|gitea|swagger|openapi|rest\s*api|endpoint|profile|bearer|mcp\s*server|meilisearch|searxng|webhook|crawl4ai)\b/i;

/**
 * Check if a user message warrants CLI tool context injection.
 * Returns false for generic messages (saves ~541 tokens).
 */
export function shouldInjectCliContext(message: string): boolean {
  return CLI_CONTEXT_KEYWORDS.test(message);
}

// ---------------------------------------------------------------------------
// Prompt context builder
// ---------------------------------------------------------------------------

/**
 * Build the CLI tool layer section for the system prompt.
 * Returns empty string when no profiles or sources are configured.
 */
export function getCliToolContext(): string {
  const profiles = state.cachedProfiles;
  const sources = loadSources();
  const accessLevels = loadAccessLevels();

  if (profiles.length === 0 && sources.length === 0) {
    return "";
  }

  const parts: string[] = [
    "\n## API & MCP Tool Access (CLI Layer)",
    "",
    "You can call external APIs and MCP servers through exec_command using ocli and mcp2cli.",
    "This is more token-efficient than loading tool schemas — discover commands on demand.",
  ];

  if (profiles.length > 0) {
    parts.push("", "### Available API Profiles (ocli)");
    for (const p of profiles) {
      const auth = p.authType ? ` (${p.authType})` : "";
      const access = accessLevels[p.name] ?? "read-write";
      const accessBadge = access === "read-only" ? " [read-only]" : "";
      parts.push(`- **${p.name}**${auth}${accessBadge} — ${p.apiBaseUrl}`);
    }
  }

  if (sources.length > 0) {
    parts.push("", "### Available MCP Sources (mcp2cli)");
    for (const s of sources) {
      parts.push(`- **${s.name}** — ${s.url} (${s.transport})`);
    }
  }

  if (profiles.length > 0) {
    parts.push(
      "",
      "### How to use ocli",
      "",
      "**Step 1 — Discover commands (REQUIRED before any API call):**",
      'exec_command(command="ocli commands --query \'list repositories\' --limit 5")',
      "",
      "**Step 2 — Read help for the exact command name from Step 1:**",
      'exec_command(command="ocli repos_search --help")',
      "",
      "**Step 3 — Execute using parameter names from --help:**",
      'exec_command(command="ocli repos_search --q test --limit 5")',
      "",
      "**Filter JSON output with --jq (preferred over shell piping):**",
      "exec_command(command=\"ocli repos_search --q test --jq '[.data[].full_name]'\")",
      "",
      "**Limit array results with --head:**",
      'exec_command(command="ocli repos_search --q test --head 5")',
      "",
      "**Combine --jq and --head for token-efficient output:**",
      "exec_command(command=\"ocli repos_search --q test --jq '[.data[] | {name: .full_name, stars: .stars_count}]' --head 10\")",
      "",
      "**Switch profiles:**",
      'exec_command(command="ocli use gitea")',
    );
  }

  if (sources.length > 0) {
    parts.push(
      "",
      "### How to use mcp2cli",
      "",
      "**List available tools (use --search to filter):**",
      'exec_command(command="mcp2cli --mcp <url> --transport <transport> --list")',
      'exec_command(command="mcp2cli --mcp <url> --list --search web")',
      "",
      "**Get tool parameters:**",
      'exec_command(command="mcp2cli --mcp <url> <tool-name> --help")',
      "",
      "**Execute a tool (use --jq/--head for concise output):**",
      'exec_command(command="mcp2cli --mcp <url> <tool-name> --param value --jq \'.results\' --head 5")',
    );
  }

  // Build rules section with dynamic read-only profile guidance
  const readOnlyProfiles = profiles.filter((p) => accessLevels[p.name] === "read-only");
  const hasReadOnlyProfiles = readOnlyProfiles.length > 0;

  parts.push(
    "",
    "### Rules",
    "- **NEVER guess command names.** Always run `ocli commands --query` first. Command names are not predictable (e.g. `repos_search` not `repo_list`).",
    "- **Always run --help before first use of any command.** Parameter names vary per API — do not assume them.",
    "- Use `--limit 5` to keep ocli discovery results concise.",
    "- **Use `--jq` and `--head` to filter output** instead of shell piping. Example: `--jq '[.data[].name]' --head 10`. Do not dump raw API responses to the user.",
    "- **ocli wraps responses in `{\"ok\": true, \"data\": [...]}`.** In --jq expressions, access the array via `.data[]`, not `.[]`.",
    "- If a command fails, read the error message carefully and fix the specific issue. Do not retry the same command or suppress errors with `2>/dev/null`.",
    "- If you already retrieved data in this conversation, use it directly instead of re-fetching.",
  );

  if (hasReadOnlyProfiles) {
    const roNames = readOnlyProfiles.map((p) => `\`${p.name}\``).join(", ");
    parts.push(
      `- **Read-only profiles** (${roNames}): switch to these for read-only lookups — they are auto-approved (no user confirmation needed).`,
      "- For write operations, switch to a read-write profile first.",
    );
  } else {
    parts.push("- For read-only lookups, prefer the read-only profile if available.");
  }

  return parts.join("\n");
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
