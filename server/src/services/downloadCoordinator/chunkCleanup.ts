/**
 * Chunk-file cleanup for the DownloadCoordinator.
 *
 * Matches both EasyDL chunk file formats alongside the main file:
 *   - EasyDL 0.x: `filename.0`, `filename.1`, ...
 *   - EasyDL 1.x: `filename.$$0`, `filename.$$1$PART`, ...
 *
 * The 1.x format was introduced after the EasyDL upgrade; the original
 * coordinator regex silently stopped catching it, leaking gigabytes of
 * orphans before the bug was spotted. {@link isEasyDLChunkFile} is the pure
 * predicate that owns the format definition; tests pin its behavior so a
 * future EasyDL bump can't silently break the GC pass again.
 */

import { existsSync, readdirSync, unlinkSync } from "fs";
import { resolve } from "path";

/**
 * Pure predicate: does `filename` look like an EasyDL chunk for `base`?
 * No filesystem access — safe to use from tests.
 */
export function isEasyDLChunkFile(filename: string, base: string): boolean {
  if (!filename.startsWith(base + ".")) return false;
  return /\.(?:\$\$\d+(?:\$PART)?|\d+)$/.test(filename);
}

/**
 * Remove the main file at `destPath` (if any) plus every EasyDL chunk file
 * sitting next to it. Best-effort throughout — directory-listing errors,
 * unlink failures, and missing files are swallowed; the function never
 * throws.
 */
export function cleanupChunks(destPath: string): void {
  try {
    if (existsSync(destPath)) unlinkSync(destPath);

    const dir = resolve(destPath, "..");
    const base = destPath.split("/").pop() ?? "";
    if (!base) return;

    const files = readdirSync(dir);
    for (const f of files) {
      if (isEasyDLChunkFile(f, base)) {
        try {
          unlinkSync(resolve(dir, f));
        } catch {
          // ignore — orphan cleanup is best effort
        }
      }
    }
  } catch {
    // best effort — directory may not exist, may be unreadable, etc.
  }
}
