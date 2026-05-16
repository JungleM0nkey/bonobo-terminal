/**
 * Per-project fs.watch lifecycle. SSE clients (the Files tab) subscribe to a
 * project and receive a debounced `pulse` on every interesting filesystem
 * change under its cwd, so the UI auto-refreshes without polling.
 *
 * Reference-counted: exactly one watcher group per project regardless of
 * how many UI clients are connected. The group is opened on the first
 * subscription and closed when the last subscriber drops.
 *
 * Skip list mirrors walkProjectCwd's DEFAULT_SKIP_DIRS — node_modules, .git,
 * dist, etc. — so build cascades don't churn the watcher endlessly.
 *
 * Linux note: `fs.watch(dir, { recursive: true })` has no native kernel
 * support on Linux (inotify is per-directory). Node/Bun implements recursion
 * by walking the tree at watch-creation time and adding one inotify FD per
 * subdirectory. The previous implementation passed `recursive: true` and
 * relied on `SKIP_DIR_PREFIXES` to filter events at emit-time — but the
 * recursive walk had already opened FDs on every node_modules/.git/dist
 * subdir before the skip list ever applied. On a project with a large
 * node_modules this leaked 70k+ FDs and starved the event loop until HTTP
 * requests returned empty replies.
 *
 * Current implementation walks the tree manually, skipping
 * SKIP_DIR_PREFIXES *before* adding watches. Dynamically-created
 * subdirectories are watched lazily on the first `rename` event their
 * parent reports.
 *
 * Debounce: 500ms. Events stream in bursts (cp/git/build/IDE save-on-blur);
 * coalescing avoids a pulse-per-byte storm.
 */

import { watch, existsSync, readdirSync, statSync, type FSWatcher } from "fs";
import { join } from "path";
import { getProject } from "./stores/projectStore.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("project-files-watcher");

const DEBOUNCE_MS = 500;

/** Path prefixes (relative to project cwd) whose events we drop on the floor.
 *  Matches walkProjectCwd's skip set so the watcher and the listing endpoint
 *  agree on what counts as "interesting". */
const SKIP_DIR_PREFIXES = [
  ".git", "node_modules", ".bun", ".next", "dist", "build", "out", "target",
  ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".cache",
  ".turbo", ".parcel-cache", ".bonobo", ".idea", ".vscode", "coverage",
];

interface ProjectWatcher {
  /** Absolute-path → live FSWatcher. One entry per watched directory. */
  handles: Map<string, FSWatcher>;
  subscribers: Set<() => void>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

const watchers = new Map<string, ProjectWatcher>();

function emitPulse(pw: ProjectWatcher): void {
  for (const sub of pw.subscribers) {
    try {
      sub();
    } catch (err) {
      log.warn(`subscriber threw: ${String(err)}`);
    }
  }
}

function schedulePulse(pw: ProjectWatcher): void {
  if (pw.debounceTimer) clearTimeout(pw.debounceTimer);
  pw.debounceTimer = setTimeout(() => {
    pw.debounceTimer = null;
    emitPulse(pw);
  }, DEBOUNCE_MS);
}

/** Attach a per-directory watcher. Idempotent; safe to call repeatedly. */
function watchDir(absPath: string, pw: ProjectWatcher): void {
  if (pw.handles.has(absPath)) return;
  let w: FSWatcher;
  try {
    w = watch(absPath, (eventType, filename) => {
      // filename may be null on some Linux rename events — treat as "dir
      // itself changed, can't filter" and pulse.
      if (!filename) {
        schedulePulse(pw);
        return;
      }
      // Skip events for paths whose basename is in the skip list (e.g. an
      // `rm -rf node_modules` event on the parent dir).
      if (SKIP_DIR_PREFIXES.includes(filename)) return;

      // A `rename` event on a watched dir can mean a child was created
      // (or deleted). If it's a new directory, lazily attach a watcher to
      // it so deep changes still produce pulses.
      if (eventType === "rename") {
        const childAbs = join(absPath, filename);
        try {
          if (statSync(childAbs).isDirectory()) {
            walkAndWatch(childAbs, pw);
          }
        } catch {
          // Child was deleted between the rename event and our stat — fine,
          // nothing to attach to. The pulse below still notifies the UI.
        }
      }
      schedulePulse(pw);
    });
    w.on("error", (err) => {
      log.warn(`fs error on ${absPath}: ${String(err)}`);
    });
    pw.handles.set(absPath, w);
  } catch (err) {
    log.warn(`failed to watch ${absPath}: ${String(err)}`);
  }
}

/** Recursively walk and add watches, skipping SKIP_DIR_PREFIXES at descent
 *  time so heavy trees (node_modules) never get inotify slots. */
function walkAndWatch(dir: string, pw: ProjectWatcher): void {
  watchDir(dir, pw);
  let entries: import("fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // unreadable / vanished — skip
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (SKIP_DIR_PREFIXES.includes(entry.name)) continue;
    walkAndWatch(join(dir, entry.name), pw);
  }
}

function startWatcher(projectId: string, cwd: string, pw: ProjectWatcher): void {
  if (pw.handles.size > 0) return;
  if (!existsSync(cwd)) {
    log.warn(`cwd missing for project ${projectId}: ${cwd}`);
    return;
  }
  walkAndWatch(cwd, pw);
  log.info(`watching ${cwd} for project ${projectId} (${pw.handles.size} dir handles)`);
}

function stopWatcher(projectId: string, pw: ProjectWatcher): void {
  if (pw.debounceTimer) {
    clearTimeout(pw.debounceTimer);
    pw.debounceTimer = null;
  }
  for (const w of pw.handles.values()) {
    try { w.close(); } catch { /* best-effort */ }
  }
  pw.handles.clear();
  watchers.delete(projectId);
  log.info(`stopped watcher for project ${projectId}`);
}

/**
 * Subscribe to filesystem change pulses for a project. Returns an unsubscribe
 * function. Returns null if the project doesn't exist.
 *
 * The first subscriber opens the fs.watch handle; the last subscriber to drop
 * closes it. Pulses are debounced 500ms so a cascade of writes coalesces to
 * a single notification.
 */
export function subscribeProjectFiles(
  projectId: string,
  onPulse: () => void,
): (() => void) | null {
  const project = getProject(projectId);
  if (!project) return null;

  let pw = watchers.get(projectId);
  if (!pw) {
    pw = { handles: new Map(), subscribers: new Set(), debounceTimer: null };
    watchers.set(projectId, pw);
    startWatcher(projectId, project.cwd, pw);
  }
  pw.subscribers.add(onPulse);

  return () => {
    const current = watchers.get(projectId);
    if (!current) return;
    current.subscribers.delete(onPulse);
    if (current.subscribers.size === 0) {
      stopWatcher(projectId, current);
    }
  };
}

/** Test/teardown helper — closes all watchers. Not wired into normal shutdown. */
export function closeAllProjectFileWatchers(): void {
  for (const [projectId, pw] of [...watchers.entries()]) {
    stopWatcher(projectId, pw);
  }
}
