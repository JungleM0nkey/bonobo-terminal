/**
 * Orphan matcher — promotes externally-downloaded GGUF files to first-class
 * HuggingFace-installed rows by matching them back to their source repo.
 *
 * Cascade per orphan (cheapest signal first):
 *   1. Hints  — `general.url` / `general.source.url` / etc embedded in GGUF
 *               metadata, parsed for `huggingface.co/<owner>/<repo>` paths.
 *   2. Search — fall back to filename-stem search on HF; ambiguity broken by
 *               matching `general.organization` / `general.basename` against
 *               candidate authors / ids.
 *   3. Size   — pre-flight: HF tree's `lfs.size` must equal local file size,
 *               otherwise the SHA can't possibly match (saves the hash).
 *   4. SHA256 — stream-hash the local file and compare to the HF tree's
 *               `lfs.sha256` (HF's `lfs.oid`, renamed by `getRepoTree`).
 *
 * On a confirmed match: the installed row's identity is rewritten in place
 * (`repoId`, `commitSha`, `blobSha256`, `presetId`) and the synthetic
 * `local/<…>` preset is replaced with a proper HF-style preset. Files on
 * disk are not moved — only the database/JSON identity changes.
 *
 * On any non-match: the row stays as `local/…` and we move on. No sidecar
 * field is written — the user can re-trigger matching later if HF state
 * changes.
 *
 * Triggered as a fire-and-forget pass after `reconcileModels()` returns,
 * and on demand via `POST /api/models/match-orphans`.
 */

import { stat } from "node:fs/promises";

import { createLogger } from "../../utils/logger.js";
import { inspectGgufHints, modelPortalEvents } from "../modelPortal.js";
import { listInstalledModels } from "../stores/modelPortalStore.js";
import type { InstalledModel } from "../../types/modelPortal.js";
import {
  findCandidatesByFilename,
  readTieBreakers,
  tryRepo,
  type MatchOutcome,
} from "./cascade.js";

const log = createLogger("orphan-matcher");

export type { MatchOutcome } from "./cascade.js";

export interface MatchSummary {
  promoted: number;
  unmatched: number;
  errored: number;
  outcomes: Array<{ filename: string; outcome: MatchOutcome }>;
}

/** Public entry: match every installed row whose repoId is still synthetic
 *  (`local/…`). Optional `repoIdFilter` lets the post-scan trigger pass only
 *  newly-registered orphans without re-walking previously-matched ones. */
export async function matchAllOrphans(repoIdFilter?: Set<string>): Promise<MatchSummary> {
  const all = listInstalledModels();
  const orphans = all.filter(
    (r) =>
      r.repoId.startsWith("local/") &&
      (!repoIdFilter || repoIdFilter.has(r.repoId)),
  );
  const summary: MatchSummary = {
    promoted: 0,
    unmatched: 0,
    errored: 0,
    outcomes: [],
  };
  // Serial — SHA-hashing two large files in parallel thrashes consumer NVMe
  // and offers no wall-clock win. Could be raised to 2 if matcher is ever
  // pinned to a server with enterprise storage.
  for (const row of orphans) {
    let outcome: MatchOutcome;
    try {
      outcome = await matchOrphan(row);
    } catch (err) {
      outcome = { kind: "error", message: String(err) };
    }
    summary.outcomes.push({ filename: row.filename, outcome });
    if (outcome.kind === "promoted") summary.promoted++;
    else if (outcome.kind === "error") summary.errored++;
    else summary.unmatched++;
  }
  log.info(
    `orphan-matcher: scanned ${orphans.length} orphan(s) — ` +
      `promoted=${summary.promoted} unmatched=${summary.unmatched} ` +
      `errored=${summary.errored}`,
  );
  // Single batch event so the UI can show one toast per pass rather than one
  // per promotion (would spam the user during a backfill of many files).
  // Only emit when promotions actually occurred — silent passes stay silent.
  if (summary.promoted > 0) {
    modelPortalEvents.emit("orphan.batch-complete", {
      promoted: summary.promoted,
      unmatched: summary.unmatched,
      errored: summary.errored,
    });
  }
  return summary;
}

/** Single-row matcher. Exposed for testing; production callers should use
 *  `matchAllOrphans` so the summary log line lands. */
export async function matchOrphan(row: InstalledModel): Promise<MatchOutcome> {
  const localSize = (await stat(row.modelPath)).size;

  // Hints — sometimes free to extract, often empty.
  const hints = await inspectGgufHints(row.modelPath);
  // Pull general.organization / general.basename for ambiguity tie-breaking
  // even when no direct URL hint is present.
  const tieBreakers = await readTieBreakers(row.modelPath);

  // Stage 1: try each hinted repo directly.
  for (const repoId of hints) {
    const result = await tryRepo(repoId, row, localSize);
    if (result.kind === "promoted" || result.kind === "size-mismatch" || result.kind === "sha-mismatch") {
      return result;
    }
    // No-candidate from a hinted repo means the filename isn't there — try
    // the next hint, or fall through to filename search.
  }

  // Stage 2: filename search.
  const candidates = await findCandidatesByFilename(row.filename, tieBreakers);
  if (candidates.length === 0) return hints.length ? { kind: "no-candidate" } : { kind: "no-hint" };
  // Try only the top tie-broken candidate per #3-b — auto-resolve only with
  // corroboration; otherwise punt rather than guess.
  const top = candidates[0];
  if (!top) return { kind: "no-candidate" };
  return await tryRepo(top, row, localSize);
}
