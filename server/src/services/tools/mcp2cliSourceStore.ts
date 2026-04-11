/**
 * mcp2cli source registry — persistence and CRUD.
 *
 * Manages the list of MCP server sources that mcp2cli can connect to.
 * Persisted to server/data/mcp2cli-sources.json with a TTL cache.
 *
 * Extracted from cliToolLayer.ts to separate source management from
 * profile orchestration and CLI binary detection.
 */

import { join } from "path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("mcp2cli-sources");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

// ---------------------------------------------------------------------------
// Config path
// ---------------------------------------------------------------------------

const MCP2CLI_SOURCES_PATH = join(SERVER_DATA_DIR, "mcp2cli-sources.json");

// ---------------------------------------------------------------------------
// TTL cache
// ---------------------------------------------------------------------------

let _sourcesCache: { data: Mcp2cliSource[]; ts: number } | null = null;
const CACHE_TTL_MS = 30_000;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function loadSources(): Mcp2cliSource[] {
  if (_sourcesCache && Date.now() - _sourcesCache.ts < CACHE_TTL_MS) return _sourcesCache.data;
  try {
    const data = loadJson<Mcp2cliSource[]>(MCP2CLI_SOURCES_PATH, []);
    _sourcesCache = { data, ts: Date.now() };
    return data;
  } catch (err) {
    log.warn(`Failed to load sources from ${MCP2CLI_SOURCES_PATH}: ${err}`);
  }
  const empty: Mcp2cliSource[] = [];
  _sourcesCache = { data: empty, ts: Date.now() };
  return empty;
}

function saveSources(sources: Mcp2cliSource[]): void {
  saveJson(MCP2CLI_SOURCES_PATH, sources);
  _sourcesCache = null; // invalidate cache after write
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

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

/** Invalidate the TTL cache (called on explicit refresh). */
export function invalidateCache(): void {
  _sourcesCache = null;
}
