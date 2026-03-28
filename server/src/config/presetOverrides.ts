/**
 * Runtime preset override layer — allows adjusting llama-server flags from the
 * settings UI without editing modelPresets.ts.
 *
 * Overrides are stored in `server/data/preset-overrides.json` and merged on top
 * of the base preset at swap/start time.
 *
 * Precedence: preset-specific override > global override > modelPresets.ts base
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "../utils/logger.js";
import { findPreset, type ModelPreset } from "./modelPresets.js";

const log = createLogger("overrides");

const DATA_DIR = join(import.meta.dir, "../../data");
const OVERRIDES_PATH = join(DATA_DIR, "preset-overrides.json");

/** Fields that can be overridden from the UI. */
export type OverridableFields = Pick<ModelPreset,
  | "contextSize"
  | "cacheTypeK"
  | "cacheTypeV"
  | "nativeToolCalling"
  | "specType"
  | "specNgramSizeN"
  | "draftMin"
  | "draftMax"
  | "cacheRam"
  | "cpuMoe"
  | "autoFit"
  | "fitMargin"
  | "gpuLayers"
  | "batchSize"
  | "ubatchSize"
  | "threads"
  | "thinkingBudget"
>;

/** Map of preset ID (or "_global") → partial overrides. */
export type OverrideMap = Record<string, Partial<OverridableFields>>;

/** In-memory cache — reloaded from disk on write or on first read. */
let cached: OverrideMap | null = null;

function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Load overrides from disk. Returns empty map if file doesn't exist. */
export function loadOverrides(): OverrideMap {
  if (cached) return cached;
  try {
    if (existsSync(OVERRIDES_PATH)) {
      const raw = readFileSync(OVERRIDES_PATH, "utf-8");
      cached = JSON.parse(raw) as OverrideMap;
      return cached;
    }
  } catch (err) {
    log.warn(`Failed to load preset overrides: ${err}`);
  }
  cached = {};
  return cached;
}

/** Save overrides to disk and update cache. */
export function saveOverrides(overrides: OverrideMap): void {
  ensureDataDir();
  writeFileSync(OVERRIDES_PATH, JSON.stringify(overrides, null, 2), "utf-8");
  cached = overrides;
  log.info(`Saved preset overrides (${Object.keys(overrides).length} entries)`);
}

/** Get overrides for a specific preset (or "_global"). */
export function getOverridesFor(presetId: string): Partial<OverridableFields> {
  return loadOverrides()[presetId] ?? {};
}

/** Set overrides for a specific preset (or "_global"). Pass empty object to clear. */
export function setOverridesFor(presetId: string, overrides: Partial<OverridableFields>): void {
  const all = { ...loadOverrides() };
  if (Object.keys(overrides).length === 0) {
    delete all[presetId];
  } else {
    all[presetId] = overrides;
  }
  saveOverrides(all);
}

/** Delete all overrides for a preset. */
export function clearOverridesFor(presetId: string): void {
  const all = { ...loadOverrides() };
  delete all[presetId];
  saveOverrides(all);
}

/**
 * Resolve a preset with overrides applied.
 * Merges: base preset ← _global overrides ← preset-specific overrides.
 * Returns the merged ModelPreset ready for presetToArgs().
 */
export function resolvePreset(presetId: string): ModelPreset | undefined {
  const base = findPreset(presetId);
  if (!base) return undefined;

  const overrides = loadOverrides();
  const global = overrides._global ?? {};
  const specific = overrides[presetId] ?? {};

  // Skip overrides for remote presets — they don't use CLI flags
  if (base.remote) return base;

  // Only merge overridable fields (prevent injection of id/modelPath/etc.)
  const merged = { ...base };
  for (const source of [global, specific]) {
    for (const [key, value] of Object.entries(source)) {
      if (isOverridableField(key) && value !== undefined) {
        (merged as Record<string, unknown>)[key] = value;
      }
    }
  }

  return merged;
}

/** Validate that a key is in the overridable field set. */
function isOverridableField(key: string): key is keyof OverridableFields {
  const allowed = new Set<string>([
    "contextSize", "cacheTypeK", "cacheTypeV", "nativeToolCalling",
    "specType", "specNgramSizeN", "draftMin", "draftMax", "cacheRam",
    "cpuMoe", "autoFit", "fitMargin", "gpuLayers", "batchSize",
    "ubatchSize", "threads", "thinkingBudget",
  ]);
  return allowed.has(key);
}

/** Validate override values. Returns error string or null if valid. */
export function validateOverrides(overrides: Partial<OverridableFields>): string | null {
  if (overrides.autoFit && overrides.cpuMoe) {
    return "autoFit and cpuMoe are mutually exclusive";
  }
  if (overrides.batchSize != null && overrides.ubatchSize != null) {
    if (overrides.ubatchSize > overrides.batchSize) {
      return "ubatchSize must be <= batchSize";
    }
  }
  if (overrides.gpuLayers != null && (overrides.gpuLayers < 0 || overrides.gpuLayers > 999)) {
    return "gpuLayers must be between 0 and 999";
  }
  if (overrides.contextSize != null && overrides.contextSize < 512) {
    return "contextSize must be at least 512";
  }
  if (overrides.threads != null && (overrides.threads < 1 || overrides.threads > 128)) {
    return "threads must be between 1 and 128";
  }
  if (overrides.cacheRam != null && overrides.cacheRam < -1) {
    return "cacheRam must be >= -1 (-1 = unlimited, 0 = disabled)";
  }
  return null;
}

/** Invalidate the in-memory cache (e.g., after external file edit). */
export function invalidateCache(): void {
  cached = null;
}
