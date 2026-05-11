/**
 * Crash-safety marker for project cwd moves.
 *
 * Problem: `POST /api/projects/:id/move-cwd` with `moveDirectory: true` does:
 *   1. UPDATE projects SET cwd = newCwd
 *   2. rename(oldCwd, newCwd)
 *
 * On a same-filesystem rename, step 2 is atomic. On a cross-filesystem
 * rename, the kernel falls back to copy-then-delete — so SIGKILL or disk
 * full mid-step leaves the DB pointing at `newCwd` while disk holds a
 * partial copy and possibly the source as well. There's no startup recovery
 * because nothing tells the server an in-flight move ever existed.
 *
 * This module fixes that with a tiny journal:
 *   - `beginMove(projectId, oldCwd, newCwd)` writes an entry before mv runs.
 *   - `finishMove(projectId)` removes the entry on success or rollback.
 *   - `reconcilePendingMoves()` runs at boot, inspects disk state for each
 *     stale entry, and either reverts the DB cwd to the source (mv never
 *     completed) or removes the marker (mv completed but the entry didn't
 *     get cleared before the process died).
 *
 * The journal lives at `~/.bonobo-terminal/pending-cwd-moves.json`. It's
 * write-cheap (a single small file rewritten on each begin/finish) and
 * survives process restart.
 */

import { join } from "path";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { USER_DATA_DIR } from "../../config/paths.js";
import { getProject, updateProject } from "./projectStore.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("cwd-move-marker");

const MARKER_PATH = join(USER_DATA_DIR, "pending-cwd-moves.json");

export interface PendingMove {
  projectId: string;
  oldCwd: string;
  newCwd: string;
  startedAt: number;
}

// In-memory mirror of the file. Kept in lockstep with the on-disk copy so
// callers don't have to re-read for the common case.
let cache: PendingMove[] | null = null;

let overridePath: string | null = null;
/** Test-only — isolate the marker file per test. */
export function __setMarkerPathForTest(path: string | null): void {
  overridePath = path;
  cache = null;
}

function pathFor(): string {
  return overridePath ?? MARKER_PATH;
}

function load(): PendingMove[] {
  if (cache) return cache;
  const file = pathFor();
  if (!existsSync(file)) {
    cache = [];
    return cache;
  }
  try {
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      cache = parsed.filter((e): e is PendingMove =>
        typeof e?.projectId === "string" &&
        typeof e?.oldCwd === "string" &&
        typeof e?.newCwd === "string" &&
        typeof e?.startedAt === "number"
      );
      return cache;
    }
  } catch (err) {
    log.warn(`Failed to parse ${file}: ${err}. Treating as empty.`);
  }
  cache = [];
  return cache;
}

function save(entries: PendingMove[]): void {
  cache = entries;
  const file = pathFor();
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(entries, null, 2));
}

/**
 * Record that a cwd move is about to happen on disk. Call this BEFORE
 * `renamePath(oldCwd, newCwd)` so a crash in between leaves a recoverable
 * journal entry.
 */
export function beginMove(projectId: string, oldCwd: string, newCwd: string): void {
  const entries = load();
  // De-dupe: a retry on the same project replaces the prior entry rather
  // than stacking.
  const filtered = entries.filter((e) => e.projectId !== projectId);
  filtered.push({ projectId, oldCwd, newCwd, startedAt: Date.now() });
  save(filtered);
}

/**
 * Clear the journal entry for `projectId`. Call this after rename success
 * OR after rollback — either way, the in-flight operation is no longer
 * in flight.
 */
export function finishMove(projectId: string): void {
  const entries = load();
  const next = entries.filter((e) => e.projectId !== projectId);
  if (next.length !== entries.length) save(next);
}

/** Snapshot accessor — primarily for tests. */
export function listPendingMoves(): PendingMove[] {
  return load().slice();
}

/**
 * Reconcile journal entries at server startup. For each entry:
 *   - source exists, dest doesn't → mv never completed (or was interrupted
 *     before any data moved). Revert the DB cwd to source.
 *   - source doesn't exist, dest exists → mv completed but the entry
 *     wasn't cleared. DB is already correct; just drop the entry.
 *   - both exist → ambiguous partial copy across filesystems. Log a warning
 *     and keep the entry for operator review; the DB stays as-is.
 *   - neither exists → catastrophic; log error and drop the entry (no way
 *     to recover automatically).
 *   - project no longer exists → drop the entry.
 *
 * Returns a summary count for logging.
 */
export function reconcilePendingMoves(): {
  reverted: number;
  finalized: number;
  ambiguous: number;
  catastrophic: number;
  projectGone: number;
} {
  const entries = load();
  if (entries.length === 0) {
    return { reverted: 0, finalized: 0, ambiguous: 0, catastrophic: 0, projectGone: 0 };
  }

  let reverted = 0, finalized = 0, ambiguous = 0, catastrophic = 0, projectGone = 0;
  const survivors: PendingMove[] = [];

  for (const entry of entries) {
    const project = getProject(entry.projectId);
    if (!project) {
      projectGone++;
      continue;
    }

    const sourceExists = existsSync(entry.oldCwd);
    const destExists = existsSync(entry.newCwd);

    if (sourceExists && !destExists) {
      updateProject(entry.projectId, { cwd: entry.oldCwd });
      log.warn(`Reverted project ${entry.projectId} cwd ${entry.newCwd} → ${entry.oldCwd} (rename never completed)`);
      reverted++;
    } else if (!sourceExists && destExists) {
      finalized++;
    } else if (sourceExists && destExists) {
      log.error(`Ambiguous half-mv for project ${entry.projectId}: both ${entry.oldCwd} and ${entry.newCwd} exist. Manual cleanup required.`);
      survivors.push(entry);
      ambiguous++;
    } else {
      log.error(`Catastrophic: neither ${entry.oldCwd} nor ${entry.newCwd} exists for project ${entry.projectId}. Cannot auto-recover.`);
      catastrophic++;
    }
  }

  save(survivors);
  return { reverted, finalized, ambiguous, catastrophic, projectGone };
}
