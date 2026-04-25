/**
 * fs.watch lifecycle for MODELS_DIR. Any `.gguf` file appearing, disappearing,
 * or being renamed fires a debounced `reconcileModels()` so the InstalledTab
 * reflects filesystem state without manual "Rescan" clicks.
 *
 * Debounce: 500ms. Batches of events (copy-in-progress, rename-then-truncate
 * from downloaders, etc.) coalesce into one reconcile.
 *
 * Concurrency: a second reconcile triggered while one is in-flight chains
 * behind the first instead of overlapping. fs.watch's event noise + the
 * `statSync` + GGUF header reads inside `parseGgufLocal` mean overlapping
 * runs would race on hf-presets.json and the installed_models table.
 *
 * Watcher lifecycle:
 *  - `startModelsWatcher()` — idempotent, called from server boot.
 *  - `restartModelsWatcher()` — called by `PUT /api/system/paths/models-dir`
 *     so the watcher follows the user's path change.
 *  - `stopModelsWatcher()` — graceful shutdown (not currently wired; here so
 *     SIGTERM handlers can use it if process supervision needs it).
 */

import { watch, type FSWatcher } from "fs";
import { getModelsDir } from "../config/paths.js";
import { reconcileModels } from "./modelPortal.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("models-watcher");

/** Batches rapid-fire events from cp/mv/rsync into a single reconcile. */
const DEBOUNCE_MS = 500;

let watcher: FSWatcher | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;

async function runReconcile(): Promise<void> {
  try {
    const result = await reconcileModels();
    const changed = result.adopted + result.autoRegistered + result.prunedPresets;
    if (changed > 0) {
      log.info(
        `[watcher] adopted=${result.adopted} autoRegistered=${result.autoRegistered} pruned=${result.prunedPresets}`,
      );
    }
  } catch (err) {
    log.warn(`[watcher] reconcile failed: ${String(err)}`);
  }
}

/** Debounce wrapper. If a reconcile is already running, chain one follow-up
 *  onto it and re-enter the debounce window if more events arrive. The
 *  invariant: exactly one `runReconcile` runs at a time, and `inflight` is
 *  non-null for the entire duration of the last chained run (not just the
 *  first). Clearing `inflight` inside `runReconcile` would race with a new
 *  `scheduleReconcile` observing `null` and kicking off a parallel run. */
function scheduleReconcile(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (inflight) {
      inflight = inflight.then(runReconcile, runReconcile);
    } else {
      inflight = runReconcile();
    }
    // Attach cleanup to WHATEVER `inflight` ended up being. Each new chain
    // overwrites `inflight`; the promise captured here nulls `inflight` only
    // if no newer chain superseded it in the meantime.
    const self = inflight;
    self.finally(() => {
      if (inflight === self) inflight = null;
    });
  }, DEBOUNCE_MS);
}

export function startModelsWatcher(): void {
  if (watcher) return;
  const dir = getModelsDir();
  try {
    watcher = watch(dir, { recursive: true }, (_eventType, filename) => {
      // Some Linux rename events arrive with filename === null (kernel
      // doesn't always surface the path). Rather than silently drop those
      // — which would mean a `rm` on a .gguf never triggers reconcile — we
      // schedule a reconcile anyway. Regular events with a non-.gguf name
      // are filtered out to avoid spamming on unrelated files.
      if (!filename) {
        scheduleReconcile();
        return;
      }
      if (!filename.endsWith(".gguf")) return;
      scheduleReconcile();
    });
    watcher.on("error", (err) => {
      log.warn(`[watcher] fs error on ${dir}: ${String(err)}`);
    });
    log.info(`[watcher] watching ${dir}`);
  } catch (err) {
    log.warn(`[watcher] failed to start on ${dir}: ${String(err)}`);
  }
}

export function stopModelsWatcher(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (watcher) {
    try {
      watcher.close();
    } catch {
      /* best-effort */
    }
    watcher = null;
  }
}

export function restartModelsWatcher(): void {
  stopModelsWatcher();
  startModelsWatcher();
}
