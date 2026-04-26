/**
 * Update checker — walks every installed model, fetches HF repo info + tree,
 * computes per-row update status. Single-flight + per-repo debounce; force
 * bypass; token-gated `lastResults` writes so a stale non-force run can't
 * stomp a fresher force run's output.
 *
 * Owns its own private state: `updateCheckedAt` Map, `lastResults`,
 * `lastResultsToken`, `inflightUpdateCheck`, `updateCheckTokenSeq`. Reset
 * helper exposed for tests.
 */

import type { InstalledModel, UpdateStatus } from "../../types/modelPortal.js";
import { UPDATE_CHECK_DEBOUNCE_MS } from "../../config/limits.js";
import { createLogger } from "../../utils/logger.js";

import { modelPortalEvents } from "./events.js";
import { getRepoInfo, getRepoTree } from "./hf/repo.js";
import {
  classifyHFError,
  noteHFFailure,
  noteHFSuccess,
} from "./hf/failureCounter.js";

const log = createLogger("modelPortal");

export interface LatestFileStatus {
  sha: string;         // repo-level sha
  blobSha256: string;
  sizeBytes: number;
}

/** Pure: compare an installed row against the latest repo state. */
export function computeUpdate(installed: InstalledModel, latest: LatestFileStatus): UpdateStatus {
  const hasUpdate = installed.blobSha256.toLowerCase() !== latest.blobSha256.toLowerCase();
  return {
    repoId: installed.repoId,
    filename: installed.filename,
    currentCommitSha: installed.commitSha,
    currentBlobSha256: installed.blobSha256,
    latestCommitSha: latest.sha,
    latestBlobSha256: latest.blobSha256,
    hasUpdate,
    sizeDelta: hasUpdate ? latest.sizeBytes - installed.sizeBytes : null,
  };
}

const updateCheckedAt = new Map<string, number>();
let lastResults: UpdateStatus[] = [];
let lastResultsToken = 0;
/** In-flight update-check slot. `token` is a monotonic id used to gate
 *  `lastResults` writes: only the highest-token completion is allowed to
 *  update shared state, so a stale non-force run can't clobber a newer
 *  force run's result. `force` lets us short-circuit reuse decisions. */
let inflightUpdateCheck: { promise: Promise<UpdateStatus[]>; force: boolean; token: number } | null = null;
let updateCheckTokenSeq = 0;

/** Return the last cached update-check results (synchronous). */
export function getCachedUpdates(): UpdateStatus[] {
  return lastResults;
}

/** Walk every installed model, fetch repo info + tree, compute update status.
 *  Per-repo debounced to UPDATE_CHECK_DEBOUNCE_MS; force=true bypasses.
 *
 *  Concurrency rules (addresses the force-race that previously let two
 *  runs race and stomp each other's `lastResults`):
 *    - No in-flight:                            start a fresh run.
 *    - In-flight force=true:                    reuse it regardless of new
 *                                               caller's force flag (force
 *                                               is a strict superset).
 *    - In-flight force=false, new caller force=false: reuse (old behavior).
 *    - In-flight force=false, new caller force=true:  start a NEW run. Both
 *                                               runs will finish; the newer
 *                                               run's token is higher, so
 *                                               only its completion writes
 *                                               `lastResults`. Earlier non-
 *                                               force callers still get the
 *                                               first run's resolved value. */
// Deliberately NOT `async`: an async wrapper would produce a fresh Promise on
// every call, defeating the single-flight promise-identity invariant (two
// concurrent callers with the same force semantics must receive the same
// underlying promise, observable via `p1 === p2`).
export function checkForUpdates(
  installed: InstalledModel[],
  force = false,
): Promise<UpdateStatus[]> {
  if (inflightUpdateCheck) {
    // If an in-flight run exists and either the new caller doesn't want force,
    // or the in-flight run is itself force, reuse it.
    if (!force || inflightUpdateCheck.force) {
      return inflightUpdateCheck.promise;
    }
    // Otherwise (non-force in-flight + force requested) fall through to start
    // a second run; token-gating on the lastResults write keeps state sane.
  }

  const token = ++updateCheckTokenSeq;
  const promise = (async () => {
    const out: UpdateStatus[] = [];
    const now = Date.now();

    // Pass through rows that weren't fully tracked (adopted legacy files have
    // empty commit/blob sha). Surfacing them as hasUpdate=false keeps them
    // visible in the UI without false-positive "update available" noise.
    const trackable: InstalledModel[] = [];
    for (const m of installed) {
      if (!m.commitSha || !m.blobSha256) {
        out.push({
          repoId: m.repoId,
          filename: m.filename,
          currentCommitSha: m.commitSha,
          currentBlobSha256: m.blobSha256,
          latestCommitSha: "",
          latestBlobSha256: "",
          hasUpdate: false,
          sizeDelta: null,
        });
        continue;
      }
      trackable.push(m);
    }

    // Group by repoId to batch tree calls
    const byRepo = new Map<string, InstalledModel[]>();
    for (const m of trackable) {
      const arr = byRepo.get(m.repoId) ?? [];
      arr.push(m);
      byRepo.set(m.repoId, arr);
    }

    for (const [repoId, models] of byRepo) {
      const lastChecked = updateCheckedAt.get(repoId) ?? 0;
      if (!force && now - lastChecked < UPDATE_CHECK_DEBOUNCE_MS) {
        for (const m of models) {
          const prior = lastResults.find((r) => r.repoId === m.repoId && r.filename === m.filename);
          out.push(prior ?? {
            repoId: m.repoId,
            filename: m.filename,
            currentCommitSha: m.commitSha,
            currentBlobSha256: m.blobSha256,
            latestCommitSha: m.commitSha,
            latestBlobSha256: m.blobSha256,
            hasUpdate: false,
            sizeDelta: null,
          });
        }
        continue;
      }

      try {
        const repo = await getRepoInfo(repoId);
        const allSameSha = models.every((m) => m.commitSha === repo.sha);
        if (allSameSha) {
          for (const m of models) {
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
          }
          updateCheckedAt.set(repoId, now);
          continue;
        }

        const tree = await getRepoTree(repoId, repo.sha);
        for (const m of models) {
          const entry = tree.find((t) => t.rfilename === m.filename);
          if (!entry || !entry.lfs) {
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
            continue;
          }
          out.push(computeUpdate(m, {
            sha: repo.sha,
            blobSha256: entry.lfs.sha256,
            sizeBytes: entry.lfs.size,
          }));
        }
        updateCheckedAt.set(repoId, now);
        noteHFSuccess(repoId);
      } catch (err) {
        const cls = classifyHFError(err);
        const promote = noteHFFailure(repoId, cls);
        const sink = promote ? log.warn : log.debug;
        sink(`update check failed for ${repoId}: ${String(err)}`);
        for (const m of models) {
          const prior = lastResults.find((r) => r.repoId === m.repoId && r.filename === m.filename);
          out.push(prior ?? {
            repoId: m.repoId,
            filename: m.filename,
            currentCommitSha: m.commitSha,
            currentBlobSha256: m.blobSha256,
            latestCommitSha: m.commitSha,
            latestBlobSha256: m.blobSha256,
            hasUpdate: false,
            sizeDelta: null,
          });
        }
      }
    }

    try {
      // Token-gate the shared-state writes: if a newer run has already landed
      // its results, drop ours on the floor. This prevents a stale non-force
      // run from clobbering a fresher force run's output.
      if (token >= lastResultsToken) {
        lastResults = out;
        lastResultsToken = token;
        const withUpdate = out.filter((u) => u.hasUpdate);
        modelPortalEvents.emit("updates.checked", { total: out.length, withUpdate: withUpdate.length });
        if (withUpdate.length > 0) {
          modelPortalEvents.emit("updates.found", { updates: withUpdate });
        }
      }
      return out;
    } finally {
      // Only null the slot if it still points at OUR run — a later force=true
      // caller may have already replaced it with its own in-flight entry.
      if (inflightUpdateCheck && inflightUpdateCheck.token === token) {
        inflightUpdateCheck = null;
      }
    }
  })();

  inflightUpdateCheck = { promise, force, token };
  return promise;
}

/** Test-only reset of the update-check single-flight state. */
export function _resetUpdateCheckStateForTests(): void {
  lastResults = [];
  lastResultsToken = 0;
  inflightUpdateCheck = null;
  updateCheckTokenSeq = 0;
  updateCheckedAt.clear();
}
