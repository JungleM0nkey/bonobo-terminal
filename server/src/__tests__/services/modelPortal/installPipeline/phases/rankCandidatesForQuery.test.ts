/**
 * rankCandidatesForQuery.test.ts — Phase D1+D2 (2026-05-13).
 *
 * Covers the pure ranker extracted from resolveCandidate.ts. Tests run
 * the helper directly with synthetic HF search results — no DB, no HTTP.
 *
 * Bun module-mock pollution caveat: this file does NOT touch
 * mock.module(). It exercises a pure function only.
 */

import { describe, expect, test } from "bun:test";
import {
  rankCandidatesForQuery,
  PHANTOM_DOWNLOAD_FLOOR,
} from "../../../../../services/modelPortal/installPipeline/phases/resolveCandidate.js";

function rec(id: string, downloads: number) {
  return { id, downloads };
}

describe("rankCandidatesForQuery", () => {
  test("auto-picks the sole official Instruct repo", () => {
    const r = rankCandidatesForQuery(
      [
        rec("Qwen/Qwen3-8B-Instruct-GGUF", 50_000),
        rec("Qwen/Qwen3-8B-Base-GGUF", 5_000),
        rec("unsloth/Qwen3-8B-Instruct-GGUF", 3_000),
      ],
      "qwen3 8b instruct",
    );
    expect(r.autoPick?.repoId).toBe("Qwen/Qwen3-8B-Instruct-GGUF");
    expect(r.topDownloads).toBe(50_000);
  });

  test("returns ambiguous when 2+ official instructs share the variant", () => {
    const r = rankCandidatesForQuery(
      [
        rec("Qwen/Qwen3-8B-Instruct-GGUF", 1_000),
        rec("Qwen/Qwen3-8B-Instruct-AWQ-GGUF", 800),
        rec("unsloth/Qwen3-8B-Instruct-GGUF", 600),
      ],
      "qwen3 8b instruct",
    );
    expect(r.autoPick).toBeNull();
    expect(r.ranked.length).toBeGreaterThanOrEqual(3);
  });

  test("downloads-dominance auto-pick when no family-name owner is in the query", () => {
    const r = rankCandidatesForQuery(
      [
        rec("bartowski/Some-8B-Coder-GGUF", 80_000),
        rec("alice/Some-Coder-Y-GGUF", 5_000),
        rec("bob/Some-Coder-Z-GGUF", 4_000),
      ],
      "8b coder model",
    );
    expect(r.autoPick?.repoId).toBe("bartowski/Some-8B-Coder-GGUF");
  });

  test("phantom-query signal: top downloads below the floor", () => {
    const r = rankCandidatesForQuery(
      [rec("someuser/Qwen3.6-8B-GGUF", PHANTOM_DOWNLOAD_FLOOR - 1)],
      "qwen3.6 8b",
    );
    // The pure ranker doesn't reject — it returns the data. The
    // PHANTOM_DOWNLOAD_FLOOR constant lets callers decide.
    expect(r.topDownloads).toBeLessThan(PHANTOM_DOWNLOAD_FLOOR);
    // No auto-pick — community trust + sub-threshold downloads.
    expect(r.autoPick).toBeNull();
  });

  test("no candidates → ranked empty + topDownloads 0", () => {
    const r = rankCandidatesForQuery([], "asdfqwer");
    expect(r.ranked).toEqual([]);
    expect(r.autoPick).toBeNull();
    expect(r.topDownloads).toBe(0);
  });

  test("filters out non-gguf repos defensively", () => {
    const r = rankCandidatesForQuery(
      [
        rec("Qwen/Qwen3-8B-Instruct", 100_000),       // no GGUF suffix
        rec("Qwen/Qwen3-8B-Instruct-GGUF", 10_000),
      ],
      "qwen3 8b instruct",
    );
    expect(r.ranked).toHaveLength(1);
    expect(r.ranked[0].repoId).toBe("Qwen/Qwen3-8B-Instruct-GGUF");
  });
});
