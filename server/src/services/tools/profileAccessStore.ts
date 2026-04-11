/**
 * Profile access level persistence with TTL cache.
 *
 * Manages read-only / read-write access level overlays for ocli profiles.
 * Auto-provisioned profiles are marked with `autoProvisioned: true` and
 * cleaned up when stale.
 *
 * Extracted from cliToolLayer.ts to separate access-level persistence from
 * profile/source management and CLI binary orchestration.
 */

import { join } from "path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("profile-access");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AccessLevel = "read-only" | "read-write";

/** Extended access level entry supporting auto-provisioned marker. */
export interface AccessLevelEntry {
  access: AccessLevel;
  autoProvisioned?: boolean;
}

// ---------------------------------------------------------------------------
// Config path
// ---------------------------------------------------------------------------

const PROFILE_ACCESS_PATH = join(SERVER_DATA_DIR, "profile-access.json");

// ---------------------------------------------------------------------------
// TTL cache
// ---------------------------------------------------------------------------

let _accessCache: { data: Record<string, AccessLevel>; ts: number } | null = null;
const CACHE_TTL_MS = 30_000;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function loadAccessLevels(): Record<string, AccessLevel> {
  if (_accessCache && Date.now() - _accessCache.ts < CACHE_TTL_MS) return _accessCache.data;
  try {
    const raw = loadJson<Record<string, string | AccessLevelEntry>>(PROFILE_ACCESS_PATH, {});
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
  } catch (err) {
    log.warn(`Failed to load access levels from ${PROFILE_ACCESS_PATH}: ${err}`);
  }
  const empty: Record<string, AccessLevel> = {};
  _accessCache = { data: empty, ts: Date.now() };
  return empty;
}

function saveAccessLevels(levels: Record<string, AccessLevel>): void {
  saveJson(PROFILE_ACCESS_PATH, levels);
  _accessCache = null; // invalidate cache after write
}

// ---------------------------------------------------------------------------
// Raw access (preserves object format for auto-provisioned markers)
// ---------------------------------------------------------------------------

export function loadAccessLevelsRaw(): Record<string, string | AccessLevelEntry> {
  return loadJson<Record<string, string | AccessLevelEntry>>(PROFILE_ACCESS_PATH, {});
}

export function saveAccessLevelsRaw(data: Record<string, string | AccessLevelEntry>): void {
  saveJson(PROFILE_ACCESS_PATH, data);
  _accessCache = null;
}

export function getAutoProvisionedNames(): string[] {
  const raw = loadAccessLevelsRaw();
  return Object.entries(raw)
    .filter(([, val]) => typeof val === "object" && val !== null && "autoProvisioned" in val && (val as AccessLevelEntry).autoProvisioned === true)
    .map(([key]) => key);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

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

/** Invalidate the TTL cache (called on explicit refresh). */
export function invalidateCache(): void {
  _accessCache = null;
}
