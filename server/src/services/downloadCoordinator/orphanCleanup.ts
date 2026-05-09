import { readdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("downloadCoordinator");

/** Files older than this are eligible for GC; younger ones are protected
 *  to avoid racing an in-flight download whose entry hasn't been persisted
 *  yet. */
const MIN_AGE_MS = 5 * 60 * 1000;

/** Match EasyDL chunk suffixes. Two formats coexist: 0.x style
 *  (`filename.0`) and 1.x style (`filename.$$0`, `filename.$$1$PART`).
 *  The narrower legacy regex missed the 1.x format and leaked orphans. */
const CHUNK_RE = /\.(?:\$\$\d+(?:\$PART)?|\d+)$/;

export interface OrphanCleanupOptions {
  /** Directory to scan. Typically the coordinator's downloadDir. */
  root: string;
  /** Set of absolute file paths the coordinator considers live. Anything
   *  matching one of these (and any chunk file derived from them) is
   *  preserved. */
  knownPaths: Set<string>;
  /** Wall-clock for tests; defaults to Date.now(). */
  now?: () => number;
}

export interface OrphanCleanupResult {
  scanned: number;
  deleted: string[];
  preserved: number;
}

/**
 * Delete `.part` and EasyDL chunk files in `root` that have no matching
 * live coordinator entry and that are older than MIN_AGE_MS. Idempotent;
 * errors during individual unlink calls are logged and skipped so a single
 * permission issue can't stall startup.
 */
export function runOrphanCleanup(opts: OrphanCleanupOptions): OrphanCleanupResult {
  const { root, knownPaths } = opts;
  const now = opts.now ?? Date.now;

  if (!existsSync(root)) {
    return { scanned: 0, deleted: [], preserved: 0 };
  }

  // Build the set of preserved basenames + their chunk siblings.
  const preservedBasenames = new Set<string>();
  for (const p of knownPaths) {
    const base = p.split("/").pop();
    if (base) preservedBasenames.add(base);
  }

  let scanned = 0;
  let preserved = 0;
  const deleted: string[] = [];

  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch (err) {
    log.warn(`orphan cleanup: cannot read ${root}: ${(err as Error).message}`);
    return { scanned: 0, deleted: [], preserved: 0 };
  }

  for (const name of entries) {
    scanned++;

    // Only inspect candidates: .part files and EasyDL chunk files.
    const isPart = name.endsWith(".part");
    const isChunk = CHUNK_RE.test(name);
    if (!isPart && !isChunk) {
      continue;
    }

    // Find the implied "main" file the candidate belongs to.
    // foo.bin.part -> foo.bin
    // foo.bin.3    -> foo.bin
    const owner = isPart
      ? name.slice(0, -".part".length)
      : name.replace(CHUNK_RE, "");

    if (preservedBasenames.has(owner)) {
      preserved++;
      continue;
    }

    // Age guard: skip files that may belong to an in-flight download whose
    // entry hasn't been persisted yet. Also skip directories — a release
    // dir like `wt_launcher_linux_1.0.3.40` matches the chunk regex on its
    // basename but obviously must not be unlinked.
    const fullPath = join(root, name);
    let mtimeMs: number;
    let isFile: boolean;
    try {
      const st = statSync(fullPath);
      if (!st.isFile()) {
        continue;
      }
      mtimeMs = st.mtimeMs;
      isFile = true;
    } catch {
      continue;
    }
    if (!isFile) continue;
    if (now() - mtimeMs < MIN_AGE_MS) {
      preserved++;
      continue;
    }

    try {
      unlinkSync(fullPath);
      deleted.push(fullPath);
    } catch (err) {
      log.warn(`orphan cleanup: failed to unlink ${fullPath}: ${(err as Error).message}`);
    }
  }

  if (deleted.length > 0) {
    log.info(`orphan cleanup: removed ${deleted.length} orphaned file(s) from ${root}`);
  }

  return { scanned, deleted, preserved };
}
