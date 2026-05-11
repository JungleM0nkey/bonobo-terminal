/**
 * Installed-inventory operations: list, delete, and reconcile.
 *
 * `reconcileModels` is the three-pass scanner that keeps MODELS_DIR, the
 * installed_models SQLite table, and hf-presets.json in sync. It's the
 * primary consumer of `__setModelsDirForTest`, and exposes the override's
 * effective value via `getCurrentModelsDir()` so the migration step
 * (which lives in its own module) can resolve the same root without
 * re-reading the override directly.
 */

import { join, basename, dirname } from "path";
import { readdir, unlink } from "fs/promises";
import { existsSync, statSync } from "fs";

import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { getModelsDir } from "../../config/paths.js";
import { reloadHFPresets } from "../../config/modelPresets.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import { fireAndForget } from "../../utils/fireAndForget.js";
import {
  upsertInstalledModel,
  listInstalledModels as storeListInstalled,
  getInstalledModel as storeGet,
  deleteInstalledModel as storeDelete,
} from "../stores/modelPortalStore.js";
import { getActivePresetId, clearOverridesFor } from "../../config/presetOverrides.js";
import { createLogger } from "../../utils/logger.js";

import { quantFromFilename } from "./filenames.js";
import { parseGgufLocal } from "./gguf.js";
import { presetIdFor, upsertHFPreset, currentHFPresetsPath } from "./presets.js";

const log = createLogger("modelPortal");

export function listInstalled(): InstalledModel[] {
  return storeListInstalled();
}

/** Unlink a path, treating ENOENT as already-done. Any other error is
 *  logged and re-thrown so the caller can refuse to claim "deleted" when
 *  the file is in fact still on disk (EBUSY, EACCES, EISDIR, EROFS, stale
 *  path post-migration, etc.). The caller is responsible for skipping any
 *  DB/preset cleanup when this throws — otherwise reconcile would re-mint
 *  an orphan preset for the surviving file on the next scan. */
async function unlinkOrThrow(p: string | null | undefined, kind: string): Promise<void> {
  if (!p) return;
  try {
    await unlink(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return;
    log.error(`deleteInstalled: failed to unlink ${kind} at ${p}: ${String(err)} (code=${code ?? "?"})`);
    throw err;
  }
}

/** Delete an installed model — file(s), SQLite row, and its auto-preset.
 *  Refuses (throws 409-tagged error) if the preset is the active one.
 *  Refuses (re-throws underlying error) if any GGUF file fails to unlink
 *  for a reason other than ENOENT — surfacing the real cause to the user
 *  instead of silently leaving an orphan on disk that reconcile would
 *  re-register on the next scan. */
export async function deleteInstalled(repoId: string, filename: string): Promise<void> {
  const m = storeGet(repoId, filename);
  if (!m) {
    const err = new Error(`Installed model not found: ${repoId}/${filename}`);
    (err as Error & { status?: number }).status = 404;
    throw err;
  }

  const active = getActivePresetId();
  if (active === m.presetId) {
    const err = new Error("Cannot delete the active model — swap to another preset first.");
    (err as Error & { status?: number }).status = 409;
    throw err;
  }

  await unlinkOrThrow(m.modelPath, "modelPath");
  if (m.splitParts) for (const p of m.splitParts) await unlinkOrThrow(p, "splitPart");
  await unlinkOrThrow(m.mmprojPath, "mmprojPath");

  // DB/JSON cleanup only after every unlink either succeeded or was ENOENT.
  // If any unlink threw above we never reach here — the row stays so the
  // user can retry once they've cleared whatever was holding the file.
  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  saveJson(presetsPath, all.filter((p) => p.id !== m.presetId));
  reloadHFPresets();

  storeDelete(repoId, filename);
}

export interface ScanResult {
  /** Existing preset, no DB row → row inserted. */
  adopted: number;
  /** No preset, bare GGUF on disk → preset+row minted. */
  autoRegistered: number;
  /** Preset's modelPath missing on disk → preset+row removed. */
  prunedPresets: number;
  /** Residual GGUFs that couldn't be auto-registered (parse + upsert failure).
   *  Expected to be empty under normal operation. */
  orphans: string[];
}

// Test-only override for reconcileModels + migration. Default to the
// configured MODELS_DIR; swap in a temp dir via __setModelsDirForTest so
// reconciliation tests can set up controlled filesystems without touching
// the real ~/models. Owned by this module because reconcile is the primary
// consumer; migration reads through the `getCurrentModelsDir()` accessor.
let _scanModelsDirOverride: string | null = null;

/** Test-only: override MODELS_DIR for `reconcileModels` and `migrateModelsToSubdirs`. */
export function __setModelsDirForTest(path: string | null): void {
  _scanModelsDirOverride = path;
}

/** Effective MODELS_DIR — test override wins if set. Exposed so the
 *  migration module can resolve the same root without touching the
 *  override variable directly. */
export function getCurrentModelsDir(): string {
  return _scanModelsDirOverride ?? getModelsDir();
}

/** Derive a stable `local/<namespace>` repoId for a bare GGUF orphan. The
 *  parent directory basename is preferred (HF-downloaded models always live
 *  under `MODELS_DIR/<owner>_<repo>/`, so a user-copied `foo/bar.gguf` gets
 *  `local/foo`). Files directly under MODELS_DIR fall back to the GGUF
 *  filename stem so each one gets its own namespace rather than colliding
 *  under `local/<modelsDirBasename>`. */
export function localRepoIdFor(absPath: string, modelsDir: string): string {
  const parentDir = dirname(absPath);
  if (parentDir === modelsDir) {
    return `local/${basename(absPath).replace(/\.gguf$/i, "")}`;
  }
  return `local/${basename(parentDir)}`;
}

/** Prune presets whose modelPath no longer exists on disk, along with any
 *  installed_models row pointing at the same presetId and any
 *  preset-overrides entry keyed on the dead id. Returns the number of
 *  presets removed.
 *
 *  Called AFTER the disk walk succeeds (see `reconcileModels`) so a
 *  transiently unavailable MODELS_DIR (NFS/SMB hiccup) doesn't silently
 *  wipe every preset on that mount. */
async function pruneDanglingPresets(): Promise<number> {
  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  const alive: HFPreset[] = [];
  const deadIds = new Set<string>();
  for (const p of all) {
    if (existsSync(p.modelPath)) {
      alive.push(p);
    } else {
      deadIds.add(p.id);
    }
  }
  if (deadIds.size === 0) return 0;
  saveJson(presetsPath, alive);
  reloadHFPresets();
  for (const row of storeListInstalled()) {
    if (deadIds.has(row.presetId)) {
      storeDelete(row.repoId, row.filename);
    }
  }
  // Clear any inference-tuning overrides keyed on dead preset ids so the user
  // doesn't accumulate stale entries in preset-overrides.json that can never
  // apply again (re-registration mints a fresh presetId).
  for (const id of deadIds) clearOverridesFor(id);
  return deadIds.size;
}

/** Reconcile MODELS_DIR with the HF preset list and installed_models table.
 *
 *  Three passes (in order):
 *    1. Prune — preset.modelPath missing on disk → remove preset + its row.
 *    2. Adopt — file matches an existing preset's modelPath but has no row
 *       → insert a stub `installed_models` row. (Legacy flow; still used for
 *       presets authored before auto-register existed.)
 *    3. Auto-register — file with no matching preset → parseGgufLocal, pair
 *       any `mmproj*.gguf` sibling in the same directory, mint a new
 *       HFPreset with `repoId = local/<parent-dir-basename>`, write both
 *       the preset and the installed_models row. parseGgufLocal falls back
 *       to filename-derived metadata on read failure, so this pass rarely
 *       produces residual orphans.
 *
 *  `knownCompanions` (basenames of every mmproj / split-part referenced by
 *  existing installed rows or presets) is consulted before auto-registering
 *  to avoid treating a legitimate companion as a standalone model. Newly
 *  auto-registered mmproj pairings feed back into the set as we iterate so
 *  a file's own paired mmproj doesn't end up re-registered as a second
 *  primary later in the same walk.
 *
 *  Non-GGUF files are ignored entirely. */
export async function reconcileModels(): Promise<ScanResult> {
  const modelsDir = getCurrentModelsDir();
  const presetsPath = currentHFPresetsPath();

  // Two-layout walk: legacy bare-filename installs live directly under
  // MODELS_DIR; new-style (post-Cluster B-1) installs live under
  // MODELS_DIR/<owner>_<repo>/. Walk both in the same pass so existing rows
  // stay discoverable while new rows land correctly. We only descend one
  // level — deeper nesting isn't a layout we emit, and recursing further
  // would pick up unrelated garbage.
  //
  // The readdir() must succeed before we prune — if MODELS_DIR itself is
  // transiently unavailable (unmounted NFS share), throwing here skips the
  // prune pass entirely rather than silently nuking every preset on that
  // mount.
  const entries = await readdir(modelsDir, { withFileTypes: true });
  const prunedPresets = await pruneDanglingPresets();
  const ggufPaths: string[] = [];
  for (const ent of entries) {
    const entPath = join(modelsDir, ent.name);
    if (ent.isFile() && ent.name.endsWith(".gguf")) {
      ggufPaths.push(entPath);
    } else if (ent.isDirectory()) {
      // Descend exactly one level — the <owner>_<repo> namespace dir.
      try {
        const nested = await readdir(entPath, { withFileTypes: true });
        for (const n of nested) {
          if (n.isFile() && n.name.endsWith(".gguf")) {
            ggufPaths.push(join(entPath, n.name));
          }
        }
      } catch {
        // Unreadable subdir — skip rather than fail the whole scan.
      }
    }
  }

  const orphans: string[] = [];
  const newlyRegisteredRepoIds = new Set<string>();
  let adopted = 0;
  let autoRegistered = 0;

  const hfPresets = loadJson<HFPreset[]>(presetsPath, []);
  const indexed = storeListInstalled();

  // Build the known-companion basename set. mmproj paths and split-part paths
  // may be absolute filesystem paths; we key on basename so the lookup matches
  // the raw `readdir` entries.
  const knownCompanions = new Set<string>();
  for (const i of indexed) {
    if (i.mmprojPath) knownCompanions.add(basename(i.mmprojPath));
    if (i.splitParts) {
      for (const p of i.splitParts) if (p) knownCompanions.add(basename(p));
    }
  }
  for (const p of hfPresets) {
    if (p.mmproj) knownCompanions.add(basename(p.mmproj));
  }

  for (const fullPath of ggufPaths) {
    const f = basename(fullPath);
    if (indexed.some((i) => i.modelPath === fullPath)) continue;
    // Companion files referenced from existing installs/presets aren't orphans.
    if (knownCompanions.has(f)) continue;
    const matchingPreset = hfPresets.find((p) => p.modelPath === fullPath);
    if (matchingPreset) {
      upsertInstalledModel({
        // Adoption uses the same repoId derivation as auto-register so an
        // adopted file and a re-auto-registered file get a consistent id
        // across scan-history (rather than `local/unknown` vs `local/foo`).
        repoId: localRepoIdFor(fullPath, modelsDir),
        filename: f,
        commitSha: "",
        blobSha256: "",
        sizeBytes: statSync(fullPath).size,
        modelPath: fullPath,
        mmprojPath: matchingPreset.mmproj ?? null,
        splitParts: null,
        ggufMetadata: {
          architecture: "unknown",
          contextLength: matchingPreset.contextSize ?? 4096,
          parameterCount: null,
          chatTemplate: null,
          quantization: quantFromFilename(f),
          hasVision: !!matchingPreset.mmproj,
        },
        presetId: matchingPreset.id,
        installedAt: Date.now(),
        lastCheckedAt: null,
      });
      adopted++;
      continue;
    }

    // mmproj GGUFs are companions — standalone they're unusable, and
    // registering one as a primary would confuse the UI. If there's any
    // non-mmproj primary in the same directory, silently skip: either it
    // will pair with this mmproj when auto-registered later in the same
    // walk, or it was adopted/indexed previously (in which case its row or
    // preset already accounts for companions). With no sibling primary it's
    // a genuine orphan — surface for ops visibility.
    if (/mmproj/i.test(f)) {
      const fileDir = dirname(fullPath);
      const hasSiblingPrimary = ggufPaths.some(
        (p) => p !== fullPath && dirname(p) === fileDir && !/mmproj/i.test(basename(p)),
      );
      if (hasSiblingPrimary) continue;
      orphans.push(fullPath);
      continue;
    }

    // Auto-register pass.
    try {
      const fileDir = dirname(fullPath);
      const mmprojSibling = ggufPaths.find(
        (p) => p !== fullPath && dirname(p) === fileDir && /mmproj/i.test(basename(p)),
      );
      const metadata = await parseGgufLocal(fullPath, f, !!mmprojSibling);
      const repoId = localRepoIdFor(fullPath, modelsDir);
      const presetId = presetIdFor(repoId, f);
      const repoTail = repoId.split("/").pop() ?? repoId;
      const preset: HFPreset = {
        id: presetId,
        label: `${repoTail} (${metadata.quantization})`,
        description: `Auto-registered local model: ${fullPath}`,
        modelPath: fullPath,
        contextSize: metadata.contextLength,
        flashAttention: true,
        jinja: false,
        noContextShift: false,
        gpuLayers: 999,
        nativeToolCalling: true,
        mmproj: mmprojSibling,
        vision: !!mmprojSibling,
      };
      await upsertHFPreset(preset);
      upsertInstalledModel({
        repoId,
        filename: f,
        commitSha: "",
        blobSha256: "",
        sizeBytes: statSync(fullPath).size,
        modelPath: fullPath,
        mmprojPath: mmprojSibling ?? null,
        splitParts: null,
        ggufMetadata: metadata,
        presetId,
        installedAt: Date.now(),
        lastCheckedAt: null,
      });
      // Prevent the mmproj sibling from being seen as an unpaired orphan or
      // standalone primary later in this same walk.
      if (mmprojSibling) knownCompanions.add(basename(mmprojSibling));
      autoRegistered++;
      newlyRegisteredRepoIds.add(repoId);
    } catch (err) {
      log.warn(`auto-register failed for ${fullPath}: ${String(err)}`);
      orphans.push(fullPath);
    }
  }
  // Background pass: try to match every newly auto-registered orphan back to
  // its source HF repo (per-file SHA verify). Fire-and-forget so reconcile
  // returns immediately; the matcher mutates installed rows in place when a
  // match is confirmed. Skipped entirely when no new orphans surfaced.
  if (newlyRegisteredRepoIds.size > 0) {
    fireAndForget(
      // Imported lazily to keep this module's import graph free of the
      // matcher (which itself imports from the portal barrel).
      import("../orphanMatcher/index.js").then((m) => m.matchAllOrphans(newlyRegisteredRepoIds)),
      "orphan-matcher",
    );
  }
  return { adopted, autoRegistered, prunedPresets, orphans };
}
