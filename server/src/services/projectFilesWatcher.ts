/**
 * Per-project fs.watch lifecycle. SSE clients (the Files tab) subscribe to a
 * project and receive a debounced `pulse` on every interesting filesystem
 * change under its cwd, so the UI auto-refreshes without polling.
 *
 * Reference-counted: exactly one fs.watch handle per project regardless of
 * how many UI clients are connected. The handle is opened on the first
 * subscription and closed when the last subscriber drops.
 *
 * Skip list mirrors walkProjectCwd's DEFAULT_SKIP_DIRS — node_modules, .git,
 * dist, etc. — so build cascades don't churn the watcher endlessly.
 *
 * Debounce: 500ms. Events stream in bursts (cp/git/build/IDE save-on-blur);
 * coalescing avoids a pulse-per-byte storm.
 */

import { watch, type FSWatcher } from "fs";
import { existsSync } from "fs";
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
  watcher: FSWatcher | null;
  subscribers: Set<() => void>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

const watchers = new Map<string, ProjectWatcher>();

/** True when `relPath`'s leading segment is in the skip list. */
function isSkippedPath(relPath: string): boolean {
  // fs.watch can deliver "" or null; treat empty as a cwd-level event (keep).
  if (!relPath) return false;
  const firstSep = relPath.indexOf("/");
  const head = firstSep === -1 ? relPath : relPath.slice(0, firstSep);
  return SKIP_DIR_PREFIXES.includes(head);
}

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

function startWatcher(projectId: string, cwd: string, pw: ProjectWatcher): void {
  if (pw.watcher) return;
  if (!existsSync(cwd)) {
    log.warn(`cwd missing for project ${projectId}: ${cwd}`);
    return;
  }
  try {
    pw.watcher = watch(cwd, { recursive: true }, (_eventType, filename) => {
      // filename may be null on Linux for some rename events; treat as
      // "something changed, can't filter" and pulse anyway.
      if (filename === null) {
        schedulePulse(pw);
        return;
      }
      if (isSkippedPath(filename)) return;
      schedulePulse(pw);
    });
    pw.watcher.on("error", (err) => {
      log.warn(`fs error on ${cwd}: ${String(err)}`);
    });
    log.info(`watching ${cwd} for project ${projectId}`);
  } catch (err) {
    log.warn(`failed to start watcher on ${cwd}: ${String(err)}`);
  }
}

function stopWatcher(projectId: string, pw: ProjectWatcher): void {
  if (pw.debounceTimer) {
    clearTimeout(pw.debounceTimer);
    pw.debounceTimer = null;
  }
  if (pw.watcher) {
    try { pw.watcher.close(); } catch { /* best-effort */ }
    pw.watcher = null;
  }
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
    pw = { watcher: null, subscribers: new Set(), debounceTimer: null };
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
