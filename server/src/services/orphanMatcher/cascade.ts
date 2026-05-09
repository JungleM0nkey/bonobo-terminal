import { basename } from "node:path";

import { createLogger } from "../../utils/logger.js";
import {
  computeFileSha256,
  getRepoInfo,
  getRepoTree,
  searchModels,
  type TreeEntry,
} from "../modelPortal.js";
import type { InstalledModel } from "../../types/modelPortal.js";
import { promote } from "./promote.js";

const log = createLogger("orphan-matcher");

export type MatchOutcome =
  | { kind: "promoted"; from: string; to: string; commitSha: string }
  | { kind: "no-hint" }
  | { kind: "no-candidate" }
  | { kind: "size-mismatch"; candidate: string }
  | { kind: "sha-mismatch"; candidate: string }
  | { kind: "error"; message: string };

export interface TieBreakers {
  organization?: string;
  basename?: string;
}

/** Resolve a candidate repo: fetch info+tree, find the sibling that matches
 *  this filename, pre-flight by size, then SHA-verify, then promote. */
export async function tryRepo(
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
export async function findCandidatesByFilename(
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

export async function readTieBreakers(filePath: string): Promise<TieBreakers> {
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
