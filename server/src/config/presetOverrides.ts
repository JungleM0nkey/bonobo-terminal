/**
 * Runtime preset override layer — allows adjusting llama-server flags from the
 * settings UI without editing modelPresets.ts.
 *
 * Overrides are stored in `server/data/preset-overrides.json` and merged on top
 * of the base preset at swap/start time.
 *
 * Precedence: preset-specific override > global override > modelPresets.ts base
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "./paths.js";
import { createLogger } from "../utils/logger.js";
import { findPreset, type ModelPreset } from "./modelPresets.js";

const log = createLogger("overrides");

const OVERRIDES_PATH = join(SERVER_DATA_DIR, "preset-overrides.json");

/** Fields that can be overridden from the UI. */
export type OverridableFields = Pick<ModelPreset,
  // GPU / offloading
  | "gpuLayers"
  | "autoFit"
  | "fitMargin"
  | "cpuMoe"
  // Context / memory
  | "contextSize"
  | "batchSize"
  | "ubatchSize"
  | "cacheTypeK"
  | "cacheTypeV"
  | "cacheRam"
  // Performance
  | "threads"
  | "parallelSlots"
  | "flashAttention"
  // Speculative decoding
  | "specType"
  | "specNgramSizeN"
  | "draftMin"
  | "draftMax"
  // Reasoning / tool calling
  | "nativeToolCalling"
  | "thinkingBudget"
  // Sampling defaults
  | "temperature"
  | "topP"
  | "minP"
  | "repeatPenalty"
>;

/** Map of preset ID (or "_global") → partial overrides. */
export type OverrideMap = Record<string, Partial<OverridableFields>>;

/** In-memory cache — reloaded from disk on write or on first read. */
let cached: OverrideMap | null = null;

function ensureDataDir(): void {
  if (!existsSync(SERVER_DATA_DIR)) {
    mkdirSync(SERVER_DATA_DIR, { recursive: true });
  }
}

/** Load overrides from disk. Returns empty map if file doesn't exist or is corrupt. */
export function loadOverrides(): OverrideMap {
  if (cached) return cached;
  if (existsSync(OVERRIDES_PATH)) {
    try {
      const raw = readFileSync(OVERRIDES_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        cached = parsed as OverrideMap;
        return cached;
      }
      log.warn("preset-overrides.json contains unexpected shape — ignoring");
    } catch (err) {
      log.warn(`preset-overrides.json is corrupt, using defaults: ${err}`);
    }
  }
  cached = {};
  return cached;
}

/** Save overrides to disk atomically and update cache.
 *  Write-to-tmp → backup → atomic rename to prevent partial-write corruption. */
export function saveOverrides(overrides: OverrideMap): void {
  ensureDataDir();
  const tmpPath = `${OVERRIDES_PATH}.tmp`;
  const bakPath = `${OVERRIDES_PATH}.bak`;
  const serialized = JSON.stringify(overrides, null, 2);
  // Step 1: write to temp file
  writeFileSync(tmpPath, serialized, "utf-8");
  // Step 2: back up current file (best-effort)
  if (existsSync(OVERRIDES_PATH)) {
    try { copyFileSync(OVERRIDES_PATH, bakPath); } catch { /* non-fatal */ }
  }
  // Step 3: atomic rename
  renameSync(tmpPath, OVERRIDES_PATH);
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

/** Merge overrides into existing ones for a preset. Existing keys not in `patch` are preserved. */
export function mergeOverridesFor(presetId: string, patch: Partial<OverridableFields>): void {
  const all = { ...loadOverrides() };
  const existing = all[presetId] ?? {};
  const merged: Partial<OverridableFields> = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (isOverridableField(key) && value !== undefined) {
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  all[presetId] = merged;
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
    "gpuLayers", "autoFit", "fitMargin", "cpuMoe",
    "contextSize", "batchSize", "ubatchSize", "cacheTypeK", "cacheTypeV", "cacheRam",
    "threads", "parallelSlots", "flashAttention",
    "specType", "specNgramSizeN", "draftMin", "draftMax",
    "nativeToolCalling", "thinkingBudget",
    "temperature", "topP", "minP", "repeatPenalty",
  ]);
  return allowed.has(key);
}

/** Validate override values. Returns error string or null if valid.
 *  When `basePreset` is provided, cross-validates against resolved values
 *  (e.g., ubatchSize against the effective batchSize). */
export function validateOverrides(
  overrides: Partial<OverridableFields>,
  basePreset?: Partial<OverridableFields>,
): string | null {
  if (overrides.autoFit && overrides.cpuMoe) {
    return "autoFit and cpuMoe are mutually exclusive";
  }
  // Cross-validate ubatchSize against effective batchSize (override or base preset)
  const effectiveBatch = overrides.batchSize ?? basePreset?.batchSize;
  const effectiveUbatch = overrides.ubatchSize ?? basePreset?.ubatchSize;
  if (effectiveBatch != null && effectiveUbatch != null) {
    if (effectiveUbatch > effectiveBatch) {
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
  if (overrides.parallelSlots != null && (overrides.parallelSlots < 1 || overrides.parallelSlots > 32)) {
    return "parallelSlots must be between 1 and 32";
  }
  if (overrides.temperature != null && (overrides.temperature < 0 || overrides.temperature > 2)) {
    return "temperature must be between 0 and 2";
  }
  if (overrides.topP != null && (overrides.topP < 0 || overrides.topP > 1)) {
    return "topP must be between 0 and 1";
  }
  if (overrides.minP != null && (overrides.minP < 0 || overrides.minP > 1)) {
    return "minP must be between 0 and 1";
  }
  if (overrides.repeatPenalty != null && (overrides.repeatPenalty < 1 || overrides.repeatPenalty > 3)) {
    return "repeatPenalty must be between 1 and 3";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Active preset persistence
// ---------------------------------------------------------------------------

const ACTIVE_PRESET_KEY = "_activePreset";

/** Get the last-active preset ID, or null if never saved. */
export function getActivePresetId(): string | null {
  const all = loadOverrides();
  const val = (all as Record<string, unknown>)[ACTIVE_PRESET_KEY];
  return typeof val === "string" ? val : null;
}

/** Persist the active preset ID so it survives server restarts. */
export function setActivePresetId(presetId: string): void {
  const all = { ...loadOverrides() };
  (all as Record<string, unknown>)[ACTIVE_PRESET_KEY] = presetId;
  saveOverrides(all);
}

// ---------------------------------------------------------------------------
// Hidden-from-provider-selection list
//
// User-driven visibility filter for the Settings → Providers → Local panel.
// Presets in this list still load (their tunings + active-preset state remain
// usable); they're just filtered out of the chat model picker. Stored as a
// flat array of preset IDs under the `_hiddenPresets` reserved key, mirroring
// the `_activePreset` pattern above.
// ---------------------------------------------------------------------------

const HIDDEN_PRESETS_KEY = "_hiddenPresets";

/** Returns the set of preset IDs the user has hidden from provider selection. */
export function getHiddenPresets(): string[] {
  const all = loadOverrides();
  const val = (all as Record<string, unknown>)[HIDDEN_PRESETS_KEY];
  return Array.isArray(val) ? val.filter((v): v is string => typeof v === "string") : [];
}

/** Is this preset currently hidden from provider selection? */
export function isPresetHidden(presetId: string): boolean {
  return getHiddenPresets().includes(presetId);
}

/** Add or remove a preset from the hidden-list. Persists to disk. */
export function setPresetHidden(presetId: string, hidden: boolean): void {
  const all = { ...loadOverrides() };
  const current = getHiddenPresets();
  const next = hidden
    ? Array.from(new Set([...current, presetId]))
    : current.filter((id) => id !== presetId);
  (all as Record<string, unknown>)[HIDDEN_PRESETS_KEY] = next;
  saveOverrides(all);
}

// ---------------------------------------------------------------------------
// Default-startup-preset override
//
// Optional override for the JSON config's `defaultPresetId`. When set, this
// wins on first boot (before any `_activePreset` is recorded). Falls back to
// the JSON `defaultPresetId` constant when unset.
// ---------------------------------------------------------------------------

const DEFAULT_PRESET_OVERRIDE_KEY = "_defaultPresetId";

/** Returns the user-set default startup preset id, or null when unset. */
export function getDefaultPresetIdOverride(): string | null {
  const all = loadOverrides();
  const val = (all as Record<string, unknown>)[DEFAULT_PRESET_OVERRIDE_KEY];
  return typeof val === "string" && val.length > 0 ? val : null;
}

/** Persist the user's chosen default startup preset. Pass `null` to clear. */
export function setDefaultPresetIdOverride(presetId: string | null): void {
  const all = { ...loadOverrides() };
  if (presetId == null) {
    delete (all as Record<string, unknown>)[DEFAULT_PRESET_OVERRIDE_KEY];
  } else {
    (all as Record<string, unknown>)[DEFAULT_PRESET_OVERRIDE_KEY] = presetId;
  }
  saveOverrides(all);
}

// ---------------------------------------------------------------------------
// Auto-tune rollback snapshots
// ---------------------------------------------------------------------------

const ROLLBACK_PREFIX = "_rollback:";

/** Save current overrides as a rollback snapshot before applying auto-tune changes. */
export function saveRollbackSnapshot(presetId: string): void {
  const all = { ...loadOverrides() };
  const current = all[presetId] ?? {};
  (all as Record<string, unknown>)[`${ROLLBACK_PREFIX}${presetId}`] = current;
  saveOverrides(all);
}

/** Get the rollback snapshot for a preset, or null if none exists. */
export function getRollbackSnapshot(presetId: string): Partial<OverridableFields> | null {
  const snap = loadOverrides()[`${ROLLBACK_PREFIX}${presetId}`];
  return snap ?? null;
}

/** Restore overrides from the rollback snapshot and delete the snapshot. */
export function restoreRollbackSnapshot(presetId: string): boolean {
  const all = { ...loadOverrides() };
  const key = `${ROLLBACK_PREFIX}${presetId}`;
  const snap = all[key];
  if (!snap) return false;
  all[presetId] = snap;
  delete all[key];
  saveOverrides(all);
  return true;
}

/** Delete the rollback snapshot (e.g., after confirming new config works). */
export function clearRollbackSnapshot(presetId: string): void {
  const all = { ...loadOverrides() };
  delete all[`${ROLLBACK_PREFIX}${presetId}`];
  saveOverrides(all);
}

/** Invalidate the in-memory cache (e.g., after external file edit). */
export function invalidateCache(): void {
  cached = null;
}
