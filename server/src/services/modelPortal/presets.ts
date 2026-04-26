/**
 * hf-presets.json read/write surface.
 *
 * Owns the test-override seam (`__setHFPresetsPathForTest`) for the path,
 * the deterministic preset-id derivation, and the atomic upsert/remove
 * helpers used by the download finalizer, the inventory reconciler, and
 * the migration step.
 */

import { join } from "path";

import type { HFPreset } from "../../types/modelPortal.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { reloadHFPresets } from "../../config/modelPresets.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";

const HF_PRESETS_PATH = join(SERVER_DATA_DIR, "hf-presets.json");

let _scanHFPresetsPathOverride: string | null = null;

/** Test-only: override the hf-presets.json path so other modules
 *  (download finalize, inventory scan, migration) all read/write the
 *  same temp file during a test. */
export function __setHFPresetsPathForTest(path: string | null): void {
  _scanHFPresetsPathOverride = path;
}

/** Effective hf-presets.json path — test override wins if set. Kept as a
 *  function (not a captured const) so the test-time swap is observed by
 *  every read/write inside this module AND any external module that calls
 *  back into us via the named exports below. */
export function currentHFPresetsPath(): string {
  return _scanHFPresetsPathOverride ?? HF_PRESETS_PATH;
}

/** Generate a stable, deterministic preset id for a (repoId, filename) pair.
 *
 *  Known cosmetic defect: when both repoId and filename contain "GGUF"
 *  (common case — e.g. `unsloth/Qwen3-8B-GGUF` + `Qwen3-8B-Q4_K_M.gguf`),
 *  the resulting id has the slug token "gguf" twice:
 *    hf-unsloth-qwen3-8b-gguf-qwen3-8b-q4-k-m-gguf
 *
 *  Left as-is deliberately (deferred item #13 — filed as "Low — polish"):
 *    - The id is never rendered in the UI; users don't see it.
 *    - presetIdFor is a stability contract. `hf-presets.json` entries,
 *      `installed_models.preset_id`, and `preset-overrides.json` keys all
 *      key on the exact output. The Update button (commit 60ed61d) relies
 *      on this invariant: a given (repoId, filename) must produce the same
 *      id across sessions / upgrades / commit-sha bumps.
 *    - Any dedup strategy (strip trailing -gguf, de-duplicate adjacent
 *      slug tokens, etc.) would shift existing users' preset ids and
 *      orphan their `preset-overrides.json` tuning settings without a
 *      data migration. Not worth the risk for a cosmetic issue.
 *
 *  If ever revisited, couple with a one-shot migration of `hf-presets.json`
 *  (id rewrite), `installed_models.preset_id`, and `preset-overrides.json`
 *  keys so none of the three desync. */
export function presetIdFor(repoId: string, filename: string): string {
  const cleaned = `${repoId}-${filename}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `hf-${cleaned}`.replace(/-+/g, "-").replace(/^-|-$/g, "");
}

/** Atomic remove from hf-presets.json by preset id. No-op if id is absent. */
export function removeHFPresetById(presetId: string): boolean {
  const path = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(path, []);
  const next = all.filter((p) => p.id !== presetId);
  if (next.length === all.length) return false;
  saveJson(path, next);
  reloadHFPresets();
  return true;
}

/** Atomic upsert into hf-presets.json. */
export async function upsertHFPreset(preset: HFPreset): Promise<void> {
  const path = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(path, []);
  const idx = all.findIndex((p) => p.id === preset.id);
  if (idx >= 0) all[idx] = preset;
  else all.push(preset);
  saveJson(path, all);
  reloadHFPresets();
}
