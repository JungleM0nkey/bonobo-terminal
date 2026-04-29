/**
 * Resolve free-text query to a concrete HF repo id. Auto-pick rule: if the
 * top-ranked candidate is "official" and is the only official candidate of
 * its variant, pick it. Otherwise persist top 5 and halt.
 */

import { searchModels } from "../../hf/search.js";
import type { PhaseResult, PipelineCtx, Candidate } from "../types.js";

const TRUSTED_REQUANTERS = new Set(["unsloth", "bartowski", "lmstudio-community"]);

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

export async function resolveCandidate(
  ctx: PipelineCtx,
  signal: AbortSignal,
): Promise<PhaseResult> {
  if (ctx.run.candidateRepo) return { kind: "advance" };

  const raw = await searchModels({ q: ctx.run.query, sort: "downloads", limit: 30 });
  if (signal.aborted) return { kind: "halt", reason: "cancelled" };

  // searchModels already filters to gguf; defensive re-filter on id.
  const ggufOnly = raw.filter((r) => /gguf/i.test(r.id));
  if (ggufOnly.length === 0) {
    return {
      kind: "fail",
      error: new Error(`No GGUF repos found for query "${ctx.run.query}"`),
    };
  }

  const downloadsByRepo = new Map(ggufOnly.map((r) => [r.id, r.downloads]));

  const ranked: Candidate[] = ggufOnly
    .slice(0, 20)
    .map((r) => ({
      repoId: r.id,
      trustTier: trustTierOf(r.id, ctx.run.query),
      variant: variantOf(r.id),
      paramsB: paramsBOf(r.id),
      fitsAtAll: true,
    }))
    .sort((a, b) => {
      const t = TRUST_RANK[a.trustTier] - TRUST_RANK[b.trustTier];
      if (t !== 0) return t;
      const ai = ggufOnly.findIndex((r) => r.id === a.repoId);
      const bi = ggufOnly.findIndex((r) => r.id === b.repoId);
      return ai - bi;
    });

  const top = ranked[0];
  if (top.trustTier === "official") {
    const sameVariantOfficial = ranked.filter(
      (c) => c.trustTier === "official" && c.variant === top.variant,
    );
    if (sameVariantOfficial.length === 1) {
      return {
        kind: "advance",
        patch: { candidateRepo: top.repoId, candidates: ranked.slice(0, 5) },
      };
    }
  }

  // Downloads-dominance fallback: when no family-name owner is in the query
  // (e.g. "8B coder model", "latest reasoning model"), auto-pick if the top
  // result is a runaway downloader. Prevents always halting for clarification
  // when one repo is obviously the right pick.
  const topDl = downloadsByRepo.get(top.repoId) ?? 0;
  const second = ranked[1];
  const secondDl = second ? downloadsByRepo.get(second.repoId) ?? 0 : 0;
  const DOMINANCE_RATIO = 3;
  const ABS_FLOOR = 10_000;
  if (topDl >= ABS_FLOOR && (!second || topDl >= secondDl * DOMINANCE_RATIO)) {
    return {
      kind: "advance",
      patch: { candidateRepo: top.repoId, candidates: ranked.slice(0, 5) },
    };
  }

  return {
    kind: "halt",
    reason: "awaiting_clarification",
    patch: { candidates: ranked.slice(0, 5) },
  };
}
