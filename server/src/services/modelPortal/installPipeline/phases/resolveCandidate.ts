/**
 * Resolve free-text query to a concrete HF repo id. Auto-pick rule: if the
 * top-ranked candidate is "official" and is the only official candidate of
 * its variant, pick it. Otherwise persist top 5 and halt.
 */

import { searchModels } from "../../hf/search.js";
import type { PhaseResult, PipelineCtx, Candidate } from "../types.js";

const TRUSTED_REQUANTERS = new Set(["unsloth", "bartowski", "lmstudio-community"]);

/**
 * Specialized variant tokens. A repoId containing one of these (as a
 * non-alphanumeric-bounded token) is a categorically different product from
 * the regular instruct/chat model — Qwen3-Embedding-0.6B is not what someone
 * asking for "qwen3 0.6b" wants. We filter these out unless the query itself
 * mentions the same token (then the user explicitly asked for that variant).
 *
 * The list is intentionally narrow: only tokens that flag a separate product
 * line. Quant labels (AWQ, GPTQ) and quality variants (instruct vs base) are
 * NOT here — those are handled by the existing variantOf() logic.
 */
const VARIANT_FILTER_TOKENS = [
  "embed",
  "embedding",
  "reranker",
  "rerank",
  "reward",
  "classifier",
  "vl",
  "vision",
  "audio",
  "omni",
] as const;

/**
 * True when repoId contains the token surrounded by non-alphanumeric
 * boundaries (start/end of string, hyphen, underscore, slash, dot, etc.).
 * Word boundaries matter for short tokens like "vl" — we want to match
 * "Qwen2-VL-7B" but NOT "overvalue".
 */
function repoIdHasVariantToken(repoId: string, token: string): boolean {
  const haystack = repoId.toLowerCase();
  const needle = token.toLowerCase();
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) return false;
    const before = idx === 0 ? "" : haystack[idx - 1]!;
    const afterIdx = idx + needle.length;
    const after = afterIdx >= haystack.length ? "" : haystack[afterIdx]!;
    const beforeOk = before === "" || !/[a-z0-9]/.test(before);
    const afterOk = after === "" || !/[a-z0-9]/.test(after);
    if (beforeOk && afterOk) return true;
    from = idx + 1;
  }
  return false;
}

/**
 * Drop candidates whose repoId carries a specialized-variant token unless the
 * query itself mentions that token. If the filter would zero out the list,
 * preserve the original (no-op fallback — safer to halt for clarification
 * than to fail with "no GGUF repos found").
 */
function filterOutSpecializedVariants<T extends { id: string }>(
  candidates: ReadonlyArray<T>,
  query: string,
): T[] {
  const q = query.toLowerCase();
  const activeTokens = VARIANT_FILTER_TOKENS.filter((t) => !q.includes(t));
  if (activeTokens.length === 0) return [...candidates];
  const filtered = candidates.filter(
    (c) => !activeTokens.some((t) => repoIdHasVariantToken(c.id, t)),
  );
  return filtered.length > 0 ? filtered : [...candidates];
}

function ownerOf(repoId: string): string {
  return repoId.split("/")[0] ?? "";
}

function trustTierOf(repoId: string, query: string): Candidate["trustTier"] {
  const owner = ownerOf(repoId).toLowerCase();
  const q = query.toLowerCase();
  if (q.includes("qwen") && owner === "qwen") return "official";
  if (q.includes("llama") && (owner === "meta-llama" || owner === "meta")) return "official";
  if (q.includes("mistral") && owner.startsWith("mistralai")) return "official";
  if (q.includes("deepseek") && owner.startsWith("deepseek")) return "official";
  if (q.includes("gemma") && owner === "google") return "official";
  if (TRUSTED_REQUANTERS.has(owner)) return "trusted-requanter";
  return "community";
}

function variantOf(repoId: string): string {
  const name = repoId.split("/")[1] ?? "";
  if (/instruct/i.test(name)) return "Instruct";
  if (/coder/i.test(name)) return "Coder";
  if (/thinking/i.test(name)) return "Thinking";
  if (/base/i.test(name)) return "Base";
  return "unknown";
}

function paramsBOf(repoId: string): number | null {
  const m = repoId.match(/(\d+(?:\.\d+)?)\s*[Bb]\b/);
  return m ? Number(m[1]) : null;
}

const TRUST_RANK: Record<Candidate["trustTier"], number> = {
  official: 0,
  "trusted-requanter": 1,
  community: 2,
};

/** Phantom-query threshold (Phase D2, 2026-05-13). When the top candidate
 *  has fewer downloads than this, the resolver treats the query as a
 *  phantom (e.g. "qwen3.6") and halts with `no_match` rather than
 *  producing an ambiguous-candidate list. */
export const PHANTOM_DOWNLOAD_FLOOR = 500;

/** Pure ranker shared by the install pipeline and the read-only
 *  `resolve_model_query` tool (Phase D1). Given the raw HF search
 *  results + query, returns the ranked candidate list, the auto-pick
 *  decision (if any), and the top downloads count for phantom
 *  detection. No DB or I/O.
 */
export function rankCandidatesForQuery(
  raw: Array<{ id: string; downloads: number }>,
  query: string,
): {
  ranked: Candidate[];
  autoPick: Candidate | null;
  topDownloads: number;
} {
  const ggufOnly = raw.filter((r) => /gguf/i.test(r.id));
  if (ggufOnly.length === 0) {
    return { ranked: [], autoPick: null, topDownloads: 0 };
  }
  const candidatePool = filterOutSpecializedVariants(ggufOnly, query);
  const downloadsByRepo = new Map(candidatePool.map((r) => [r.id, r.downloads]));

  const ranked: Candidate[] = candidatePool
    .slice(0, 20)
    .map((r) => ({
      repoId: r.id,
      trustTier: trustTierOf(r.id, query),
      variant: variantOf(r.id),
      paramsB: paramsBOf(r.id),
      fitsAtAll: true,
    }))
    .sort((a, b) => {
      const t = TRUST_RANK[a.trustTier] - TRUST_RANK[b.trustTier];
      if (t !== 0) return t;
      const ai = candidatePool.findIndex((r) => r.id === a.repoId);
      const bi = candidatePool.findIndex((r) => r.id === b.repoId);
      return ai - bi;
    });

  if (ranked.length === 0) return { ranked: [], autoPick: null, topDownloads: 0 };
  const top = ranked[0];
  const topDownloads = downloadsByRepo.get(top.repoId) ?? 0;

  // Sole-official-of-variant auto-pick.
  if (top.trustTier === "official") {
    const sameVariantOfficial = ranked.filter(
      (c) => c.trustTier === "official" && c.variant === top.variant,
    );
    if (sameVariantOfficial.length === 1) {
      return { ranked, autoPick: top, topDownloads };
    }
  }

  // Downloads-dominance fallback.
  const second = ranked[1];
  const secondDl = second ? downloadsByRepo.get(second.repoId) ?? 0 : 0;
  const DOMINANCE_RATIO = 3;
  const ABS_FLOOR = 10_000;
  if (topDownloads >= ABS_FLOOR && (!second || topDownloads >= secondDl * DOMINANCE_RATIO)) {
    return { ranked, autoPick: top, topDownloads };
  }

  return { ranked, autoPick: null, topDownloads };
}

export async function resolveCandidate(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  if (ctx.run.candidateRepo) return { kind: "advance" };

  const raw = await searchModels({ q: ctx.run.query, sort: "downloads", limit: 30 });
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  const { ranked, autoPick, topDownloads } = rankCandidatesForQuery(raw, ctx.run.query);

  if (ranked.length === 0) {
    return {
      kind: "fail",
      error: new Error(`No GGUF repos found for query "${ctx.run.query}"`),
    };
  }

  // Phantom-query rejection (Phase D2). When the top candidate's downloads
  // are below the floor, the resolver halts with a specific `no_match`
  // signal so the LLM sees a clear "did you mean" hint via the failed
  // run's errorMessage instead of an opaque ambiguous list.
  if (topDownloads < PHANTOM_DOWNLOAD_FLOOR) {
    const suggestions = ranked.slice(0, 3).map((c) => c.repoId).join(", ");
    return {
      kind: "fail",
      error: new Error(
        `query "${ctx.run.query}" didn't match a popular model — try \`resolve_model_query\` first. ` +
          (suggestions ? `Closest repos: ${suggestions}` : ""),
      ),
      patch: { candidates: ranked.slice(0, 5) },
    };
  }

  if (autoPick) {
    return {
      kind: "advance",
      patch: { candidateRepo: autoPick.repoId, candidates: ranked.slice(0, 5) },
    };
  }

  return {
    kind: "halt",
    reason: "awaiting_clarification",
    patch: { candidates: ranked.slice(0, 5) },
  };
}
