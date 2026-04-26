/**
 * Cluster B-2: one-shot migration of legacy bare-path installs into the
 * new `MODELS_DIR/<owner>_<repo>/` layout. Sentinel-guarded so it runs
 * exactly once per host. Per-row atomic with rollback on partial failure;
 * the sentinel still gets written even if every row failed (rerunning a
 * persistently-broken row on every boot would only generate noise).
 *
 * Resolves the active MODELS_DIR via `getCurrentModelsDir()` (exported
 * by inventory.ts) so the test override seam stays single-sourced.
 */

import { join, sep, basename, dirname } from "path";
import { rename, unlink, copyFile, mkdir, writeFile } from "fs/promises";
import { existsSync } from "fs";

import type { HFPreset } from "../../types/modelPortal.js";
import { USER_DATA_DIR } from "../../config/paths.js";
import { reloadHFPresets } from "../../config/modelPresets.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import {
  upsertInstalledModel,
  listInstalledModels as storeListInstalled,
} from "../stores/modelPortalStore.js";
import { createLogger } from "../../utils/logger.js";

import { repoIdToSlug } from "./filenames.js";
import { currentHFPresetsPath } from "./presets.js";
import { getCurrentModelsDir } from "./inventory.js";

const log = createLogger("modelPortal");

/** Sentinel file marking that the one-shot bare-path → subdir migration has
 *  completed (successfully or otherwise — see `migrateModelsToSubdirs` for
 *  why we write this even when rows fail). Mirrors the `.models-seeded`
 *  pattern used by seedModelsOnce. */
const SENTINEL_DEFAULT_PATH = join(USER_DATA_DIR, ".models-namespaced");
let _sentinelPathOverride: string | null = null;

/** Test-only: override the sentinel-file path so tests don't pollute the
 *  real `~/.bonobo-terminal/` directory. */
export function __setSentinelPathForTest(path: string | null): void {
  _sentinelPathOverride = path;
}

function currentSentinelPath(): string {
  return _sentinelPathOverride ?? SENTINEL_DEFAULT_PATH;
}

/** Parallel-invocation guard. Promise-sharing so a second concurrent caller
 *  awaits the same in-flight run instead of kicking off a duplicate. */
let _migrationInflight: Promise<MigrationResult> | null = null;

/** Test-only: reset both the sentinel-override and the in-flight guard. Called
 *  in `beforeEach`/`afterEach` to isolate tests from one another. */
export function _resetMigrationStateForTests(): void {
  _migrationInflight = null;
}

export interface MigrationResult {
  migrated: number;
  skipped: number;
  failed: number;
  alreadyMigrated: number;
}

/** Move a single file from `from` → `to`. Uses `rename` first; falls back to
 *  `copyFile` + `unlink` on EXDEV (cross-device — rename can't span mounts).
 *  Mirrors the same pattern used in `finalizeBundle`. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EXDEV") {
      await copyFile(from, to);
      await unlink(from);
    } else {
      throw err;
    }
  }
}

/** Best-effort rollback for a list of (newPath → oldPath) moves that
 *  already landed before we hit a failure. Any rollback error is logged but
 *  swallowed — we're already in an error path, and partial rollback is better
 *  than none. */
async function rollbackMoves(moves: Array<{ from: string; to: string }>): Promise<void> {
  for (const m of moves.slice().reverse()) {
    try {
      await moveFile(m.to, m.from); // move it BACK
    } catch (err) {
      log.warn(`[models-migrate] rollback failed for ${m.to} → ${m.from}: ${String(err)}`);
    }
  }
}

/** Rewrite a single preset's paths in hf-presets.json if it matches the
 *  `oldModelPath`. Preset list is a read-modify-write (same pattern as the
 *  existing `upsertHFPreset` / `deleteInstalled` in this file). */
function rewritePresetPaths(
  oldModelPath: string,
  newModelPath: string,
  oldMmprojPath: string | null,
  newMmprojPath: string | null,
): boolean {
  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  let changed = false;
  for (const p of all) {
    if (p.modelPath === oldModelPath) {
      p.modelPath = newModelPath;
      changed = true;
    }
    if (oldMmprojPath && p.mmproj === oldMmprojPath && newMmprojPath) {
      p.mmproj = newMmprojPath;
      changed = true;
    }
  }
  if (changed) {
    saveJson(presetsPath, all);
    reloadHFPresets();
  }
  return changed;
}

/** One-shot boot-time migration: move every pre-B-1 `installed_models` row's
 *  files into a `MODELS_DIR/<owner>_<repo>/` subdirectory, rewrite the row's
 *  `model_path` / `mmproj_path` / `split_parts`, and rewrite the matching
 *  preset entry in hf-presets.json.
 *
 *  Guarded by a sentinel file so it only runs once across all boots. The
 *  sentinel is written even if individual rows fail — re-running the
 *  migration every boot on a persistently-broken row would be noisy and
 *  would never fix the underlying cause.
 *
 *  Per-row atomic: each row's moves + DB write + preset write happen inside
 *  a try/catch. On failure, files already moved for THAT row are rolled
 *  back and the DB row stays untouched. Other rows proceed independently.
 *
 *  Parallel-invocation safe: concurrent callers share the same in-flight
 *  promise. Post-sentinel, a call is a pure no-op (no DB query). */
export function migrateModelsToSubdirs(): Promise<MigrationResult> {
  if (_migrationInflight) return _migrationInflight;
  const p = (async (): Promise<MigrationResult> => {
    const sentinelPath = currentSentinelPath();
    if (existsSync(sentinelPath)) {
      return { migrated: 0, skipped: 0, failed: 0, alreadyMigrated: 0 };
    }

    const modelsDir = getCurrentModelsDir();
    const rows = storeListInstalled();

    let migrated = 0;
    let skipped = 0;
    let failed = 0;
    let alreadyMigrated = 0;

    for (const row of rows) {
      // Determine migration bucket based on the row's current modelPath.
      const parent = dirname(row.modelPath);
      const underModelsDirTop = parent === modelsDir;
      const underNestedSubdir =
        row.modelPath.startsWith(modelsDir + sep) && !underModelsDirTop;

      if (underNestedSubdir) {
        // Already sitting in MODELS_DIR/<subdir>/…
        alreadyMigrated++;
        continue;
      }
      if (!underModelsDirTop) {
        // Row is pointing somewhere else entirely — don't touch it.
        log.warn(
          `[models-migrate] skipping ${row.repoId}/${row.filename} — modelPath ${row.modelPath} is not under MODELS_DIR ${modelsDir}`,
        );
        skipped++;
        continue;
      }

      // Compute the target layout.
      let ownerSlug: string;
      try {
        ownerSlug = repoIdToSlug(row.repoId);
      } catch (err) {
        log.warn(
          `[models-migrate] skipping ${row.repoId}/${row.filename} — repoId slug failed: ${String(err)}`,
        );
        skipped++;
        continue;
      }
      const targetDir = join(modelsDir, ownerSlug);
      const newModelPath = join(targetDir, basename(row.modelPath));
      const newMmprojPath = row.mmprojPath
        ? join(targetDir, basename(row.mmprojPath))
        : null;
      const newSplitParts = row.splitParts
        ? row.splitParts.map((sp) => join(targetDir, basename(sp)))
        : null;

      // Build the file-move plan. Primary first, then mmproj, then split
      // parts. Legacy rows (pre-dedup) may have the primary path in
      // splitParts; the `from === row.modelPath` guard below de-dupes them
      // so we don't try to move the primary twice. New rows have splitParts
      // that exclude the primary, so the guard is a no-op for them.
      const moves: Array<{ from: string; to: string }> = [];
      moves.push({ from: row.modelPath, to: newModelPath });
      if (row.mmprojPath && newMmprojPath) {
        moves.push({ from: row.mmprojPath, to: newMmprojPath });
      }
      if (row.splitParts && newSplitParts) {
        for (let i = 0; i < row.splitParts.length; i++) {
          const from = row.splitParts[i];
          const to = newSplitParts[i];
          if (from === row.modelPath) continue; // already scheduled as primary
          moves.push({ from, to });
        }
      }

      const completed: Array<{ from: string; to: string }> = [];
      try {
        await mkdir(targetDir, { recursive: true });
        for (const m of moves) {
          await moveFile(m.from, m.to);
          completed.push(m);
        }

        // DB update: rewrite paths, preserve all other columns.
        upsertInstalledModel({
          ...row,
          modelPath: newModelPath,
          mmprojPath: newMmprojPath,
          splitParts: newSplitParts,
        });

        // Preset update — tolerate missing match (a row could pre-date the
        // preset system or have had its preset pruned manually).
        try {
          rewritePresetPaths(
            row.modelPath,
            newModelPath,
            row.mmprojPath,
            newMmprojPath,
          );
        } catch (err) {
          log.warn(
            `[models-migrate] preset rewrite failed for ${row.repoId}/${row.filename}: ${String(err)}`,
          );
        }

        log.info(
          `[models-migrate] migrated ${row.repoId} — files moved to ${targetDir}/`,
        );
        migrated++;
      } catch (err) {
        log.warn(
          `[models-migrate] failed to migrate ${row.repoId}/${row.filename}: ${String(err)}`,
        );
        await rollbackMoves(completed);
        failed++;
      }
    }

    // Always write the sentinel. Even if every row failed, we don't want to
    // rechew them on every boot — operator intervention is required anyway.
    try {
      await mkdir(dirname(sentinelPath), { recursive: true });
      await writeFile(
        sentinelPath,
        JSON.stringify({ migratedAt: Date.now(), migrated, skipped, failed, alreadyMigrated }),
        "utf-8",
      );
    } catch (err) {
      log.warn(`[models-migrate] failed to write sentinel ${sentinelPath}: ${String(err)}`);
    }

    return { migrated, skipped, failed, alreadyMigrated };
  })();
  _migrationInflight = p;
  return p;
}
