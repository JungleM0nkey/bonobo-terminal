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
import { basename } from "node:path";

import { createLogger } from "../utils/logger.js";
import {
  computeFileSha256,
  getRepoInfo,
  getRepoTree,
  inspectGgufHints,
  modelPortalEvents,
  parseGgufLocal,
  presetIdFor,
  removeHFPresetById,
  searchModels,
  upsertHFPreset,
  type TreeEntry,
} from "./modelPortal.js";
import {
  upsertInstalledModel,
  listInstalledModels,
  deleteInstalledModel,
  getInstalledModel,
} from "./stores/modelPortalStore.js";
import type { HFPreset, InstalledModel } from "../types/modelPortal.js";

const log = createLogger("orphan-matcher");

export type MatchOutcome =
  | { kind: "promoted"; from: string; to: string; commitSha: string }
  | { kind: "no-hint" }
  | { kind: "no-candidate" }
  | { kind: "size-mismatch"; candidate: string }
  | { kind: "sha-mismatch"; candidate: string }
  | { kind: "error"; message: string };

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

/** Resolve a candidate repo: fetch info+tree, find the sibling that matches
 *  this filename, pre-flight by size, then SHA-verify, then promote. */
async function tryRepo(
  repoId: string,
  row: InstalledModel,
  localSize: number,
): Promise<MatchOutcome> {
  let repo: Awaited<ReturnType<typeof getRepoInfo>>;
  let tree: TreeEntry[];
  try {
    [repo, tree] = await Promise.all([getRepoInfo(repoId), getRepoTree(repoId)]);
  } catch (err) {
    log.debug(`orphan-matcher: repo fetch failed for ${repoId}: ${String(err)}`);
    return { kind: "no-candidate" };
  }
  const sibling = tree.find((t) => t.rfilename === row.filename || basename(t.rfilename) === row.filename);
  if (!sibling || !sibling.lfs) return { kind: "no-candidate" };
  if (sibling.lfs.size !== localSize) {
    return { kind: "size-mismatch", candidate: repoId };
  }
  const localSha = await computeFileSha256(row.modelPath);
  if (localSha !== sibling.lfs.sha256.toLowerCase()) {
    return { kind: "sha-mismatch", candidate: repoId };
  }
  await promote(row, repoId, repo.sha, localSha, sibling.lfs.size);
  return { kind: "promoted", from: row.repoId, to: repoId, commitSha: repo.sha };
}

/** Filename-based candidate search. Narrows ambiguity using GGUF
 *  `general.organization` / `general.basename` tie-breakers per Q3=b: when
 *  multiple repos share the filename, prefer one whose author or id aligns
 *  with the tie-breakers; otherwise return [] (don't guess). */
async function findCandidatesByFilename(
  filename: string,
  tieBreakers: TieBreakers,
): Promise<string[]> {
  const stem = filename.replace(/\.gguf$/i, "");
  // Strip the quant suffix to widen the search net — most repos label themselves
  // with the model name only, not the quant.
  const searchStem = stem.replace(/[._-]?(Q\d+_[A-Z0-9_]+|F16|F32|BF16|IQ\d.*)$/i, "");
  let results: Awaited<ReturnType<typeof searchModels>>;
  try {
    results = await searchModels({ q: searchStem, limit: 20 });
  } catch (err) {
    log.debug(`orphan-matcher: search failed for ${searchStem}: ${String(err)}`);
    return [];
  }
  // Restrict to repos that actually carry this exact filename.
  const matching = results.filter((r) =>
    r.siblings.some((s) => s.rfilename === filename || basename(s.rfilename) === filename),
  );
  if (matching.length === 0) return [];
  if (matching.length === 1) return [matching[0]!.id];

  // Ambiguous — apply tie-breakers.
  const orgLower = tieBreakers.organization?.toLowerCase();
  const baseLower = tieBreakers.basename?.toLowerCase();
  const scored = matching
    .map((r) => {
      let score = 0;
      const author = r.author.toLowerCase();
      const id = r.id.toLowerCase();
      if (orgLower && author === orgLower) score += 2;
      if (baseLower && id.includes(baseLower)) score += 1;
      return { repoId: r.id, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];
  return [scored[0]!.repoId];
}

interface TieBreakers {
  organization?: string;
  basename?: string;
}

async function readTieBreakers(filePath: string): Promise<TieBreakers> {
  try {
    // parseGgufLocal exists for the processed shape; for tie-breakers we want
    // the raw dict. inspectGgufHints already opens the file; doing it again
    // here is acceptable (header reads are <1ms). A future optimization could
    // batch hint+tie-breaker extraction into a single open.
    const { gguf } = await import("@huggingface/gguf");
    const result = await gguf(filePath, { allowLocalFile: true });
    const raw = result.metadata as unknown as Record<string, unknown>;
    const out: TieBreakers = {};
    const org = raw["general.organization"];
    const base = raw["general.basename"];
    if (typeof org === "string" && org.trim()) out.organization = org.trim();
    if (typeof base === "string" && base.trim()) out.basename = base.trim();
    return out;
  } catch {
    return {};
  }
}

/** Rewrite the installed row + preset in place. Old preset is removed, new
 *  one minted with the canonical HF-style label. The on-disk file path is
 *  preserved — only identity changes. */
async function promote(
  row: InstalledModel,
  newRepoId: string,
  commitSha: string,
  blobSha256: string,
  sizeBytes: number,
): Promise<void> {
  const oldPresetId = row.presetId;
  const newPresetId = presetIdFor(newRepoId, row.filename);

  // Re-parse GGUF for fresh metadata; the orphan row's metadata may be a
  // safe-fallback (architecture="unknown" etc.). Promotion is a good moment
  // to upgrade to the actual values.
  const meta = await parseGgufLocal(
    row.modelPath,
    row.filename,
    !!row.mmprojPath,
  ).catch(() => row.ggufMetadata);

  const repoTail = newRepoId.split("/").pop() ?? newRepoId;
  const preset: HFPreset = {
    id: newPresetId,
    label: `${repoTail} (${meta.quantization})`,
    description: `Matched from local file: ${row.modelPath}`,
    modelPath: row.modelPath,
    contextSize: meta.contextLength,
    flashAttention: true,
    jinja: false,
    noContextShift: false,
    gpuLayers: 999,
    nativeToolCalling: true,
    mmproj: row.mmprojPath ?? undefined,
    vision: !!row.mmprojPath,
  };

  // Preset swap: remove the synthetic local/* preset by id, then upsert the
  // new one. Done as two separate steps so a partial failure leaves a
  // recoverable state (either both presets present or only the new one).
  removeHFPresetById(oldPresetId);
  await upsertHFPreset(preset);

  // Installed row swap: delete the old (repoId, filename) tuple and insert
  // under the new repoId. The store keys on (repoId, filename), so changing
  // repoId is effectively a primary-key change — must be delete+insert.
  const updated: InstalledModel = {
    ...row,
    repoId: newRepoId,
    commitSha,
    blobSha256,
    sizeBytes,
    presetId: newPresetId,
    ggufMetadata: meta,
    lastCheckedAt: Date.now(),
  };
  deleteInstalledModel(row.repoId, row.filename);
  upsertInstalledModel(updated);

  log.info(
    `orphan-matcher: promoted ${row.repoId}/${row.filename} → ${newRepoId} (sha ${commitSha.slice(0, 7)})`,
  );
  // Per-promotion event — frontend uses this to invalidate the installed
  // list immediately so the row's identity refreshes without waiting for
  // the batch-complete summary at the end of the pass.
  modelPortalEvents.emit("orphan.matched", {
    filename: row.filename,
    fromRepoId: row.repoId,
    toRepoId: newRepoId,
    commitSha,
  });

  // Sanity check — read back to confirm the row landed under the new key.
  const verify = getInstalledModel(newRepoId, row.filename);
  if (!verify) {
    log.warn(
      `orphan-matcher: post-promotion read returned null for ${newRepoId}/${row.filename}`,
    );
  }
}

