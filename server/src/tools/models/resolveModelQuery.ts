/**
 * resolve_model_query — read-tier pre-flight resolver.
 *
 * Phase D1 (2026-05-13 chat-stream-reliability roadmap). Today the only
 * way to disambiguate a fuzzy install request ("qwen3.6", "8b coder model")
 * is to call `install_model_for_hardware`, which creates a SQLite run row,
 * spends an approval, and halts in `awaiting_clarification`. That's
 * expensive UX-wise for a question the model could resolve up front.
 *
 * This tool reproduces the resolver's ranking *without* DB writes so a
 * fuzzy query can be turned into one of three outcomes:
 *
 *   - status="confident": exactly one official + downloads-dominant pick
 *     → embed repoId + filename hint for the model to feed back into
 *       install_model_for_hardware
 *   - status="ambiguous": 2+ plausible candidates → numbered list for the
 *       LLM to present, then wait for the user to choose
 *   - status="no_match": zero candidates or top has sub-threshold downloads
 *       → phantom query (e.g. "qwen3.6" — Qwen3.6 doesn't exist)
 *
 * Imports the ranking heuristics from resolveCandidate.ts via an exported
 * helper rather than reimplementing — phantom-query rules need to stay
 * synchronised between the pipeline and the pre-flight tool.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { searchModels } from "../../services/modelPortal/hf/search.js";
import { rankCandidatesForQuery, PHANTOM_DOWNLOAD_FLOOR } from "../../services/modelPortal/installPipeline/phases/resolveCandidate.js";

interface Args {
  query?: string;
  ctxTarget?: number;
}

registerTool("resolve_model_query", async (rawArgs) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.query || typeof args.query !== "string") {
    throw new Error("resolve_model_query: 'query' is required (string)");
  }

  const raw = await searchModels({ q: args.query, sort: "downloads", limit: 30 });
  const { ranked, autoPick, topDownloads } = rankCandidatesForQuery(
    raw,
    args.query,
  );

  // Phantom-query rejection: no candidates at all, or top has fewer
  // downloads than the floor (Phase D2). Surface a clear next-step
  // hint so the model can present "did you mean" to the user.
  if (ranked.length === 0 || topDownloads < PHANTOM_DOWNLOAD_FLOOR) {
    const suggestions = ranked.slice(0, 3).map((c) => c.repoId);
    return JSON.stringify({
      status: "no_match",
      message:
        `No matching GGUF model found for "${args.query}". ` +
        (suggestions.length > 0
          ? `Did you mean: ${suggestions.join(", ")}?`
          : `Try a more specific query (e.g. "qwen3 8b instruct").`),
      candidates: ranked.slice(0, 5),
    });
  }

  if (autoPick) {
    return JSON.stringify({
      status: "confident",
      repoId: autoPick.repoId,
      trustTier: autoPick.trustTier,
      variant: autoPick.variant,
      paramsB: autoPick.paramsB,
      message:
        `Confident match: ${autoPick.repoId}. ` +
        `Pass repoId="${autoPick.repoId}" to install_model_for_hardware to skip resolver halt.`,
    });
  }

  return JSON.stringify({
    status: "ambiguous",
    candidates: ranked.slice(0, 5),
    message:
      `Multiple plausible matches for "${args.query}". ` +
      `Present the numbered candidate list to the user and wait for their pick before calling install_model_for_hardware.`,
  });
});
