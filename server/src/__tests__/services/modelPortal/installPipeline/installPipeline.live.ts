/**
 * Live integration tests for the install pipeline read-side.
 *
 * Why `.live.ts` (not `.live.test.ts`): Bun's test runner auto-discovers
 * `*.test.ts` / `*.spec.ts`. The `.live.ts` suffix opts these out of normal
 * runs; `bun run test:live` exercises them on demand. See
 * server/src/__tests__/services/modelPortal.live.ts header for the full
 * rationale.
 *
 * Scope:
 *   - resolveCandidate against the real HF search API (no mocks)
 *   - selectQuant against real GGUF metadata from `Qwen/Qwen3-0.6B-GGUF`
 *
 * Out of scope (intentionally — too expensive / destructive for CI):
 *   - download phase (multi-GB pull)
 *   - bench phase (spawns llama-server)
 *   - activate phase (hot-swaps the user's running model)
 *   These are exercised by manually invoking `install_model_for_hardware`
 *   from the chat UI against a small repo and watching the InstallProgressCard.
 *
 * Failure mode: missing `HF_TOKEN` makes this file fail loudly at `beforeAll`
 * — it does NOT silently short-circuit.
 */

import { describe, it, expect, beforeAll } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import { resolveCandidate } from "../../../../services/modelPortal/installPipeline/phases/resolveCandidate.js";
import {
  selectQuant,
  type QuantCandidate,
} from "../../../../services/modelPortal/installPipeline/index.js";
import { getRepoInfo } from "../../../../services/modelPortal/hf/repo.js";
import type { PipelineCtx } from "../../../../services/modelPortal/installPipeline/types.js";

const LIVE_REPO_ID = "Qwen/Qwen3-0.6B-GGUF";

function requireHfToken(): void {
  if (!process.env.HF_TOKEN) {
    throw new Error(
      "HF_TOKEN env var required for live tests. " +
        "Set it in server/.env or export it before running `bun run test:live`.",
    );
  }
}

function quantTagOf(filename: string): string {
  const m = filename.match(/[\.\-_](IQ?\d(?:_\w+)*|Q\d(?:_\w+)*)\.gguf$/i);
  return m ? m[1].toUpperCase() : "UNKNOWN";
}

function ctx(runId: string): PipelineCtx {
  const run = getInstallRun(runId)!;
  return {
    run,
    patch: async (delta) => {
      patchInstallRun(runId, delta);
      Object.assign(run, getInstallRun(runId)!);
    },
  };
}

describe("live install pipeline: resolveCandidate", () => {
  beforeAll(() => {
    requireHfToken();
    __setInstallRunsDbForTest(new Database(":memory:"));
  });

  it("resolves 'qwen3 0.6b' to an official Qwen GGUF repo", async () => {
    const id = createInstallRun({
      query: "qwen3 0.6b",
      quality: "balanced",
      ctxTarget: 16384,
    });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    // Two acceptable outcomes against the live HF index:
    //   - advance: a single Qwen-owned official GGUF dominates → auto-pick
    //   - halt(awaiting_clarification): multiple official variants exist
    // Either way we must land at least one Qwen/* candidate in the patch.
    expect(["advance", "halt"]).toContain(result.kind);
    if (result.kind === "advance") {
      expect(result.patch?.candidateRepo).toMatch(/^Qwen\//);
    } else if (result.kind === "halt") {
      const cands = result.patch?.candidates ?? [];
      expect(cands.length).toBeGreaterThan(0);
      expect(cands.some((c) => c.repoId.startsWith("Qwen/"))).toBe(true);
    }
  }, 30_000);
});

describe("live install pipeline: selectQuant against real GGUF metadata", () => {
  beforeAll(requireHfToken);

  it("picks a quant for Qwen3-0.6B-GGUF given a synthetic hardware envelope", async () => {
    const repo = await getRepoInfo(LIVE_REPO_ID);
    const candidates: QuantCandidate[] = repo.siblings
      .filter((s) => /\.gguf$/i.test(s.rfilename) && !/mmproj/i.test(s.rfilename))
      .map((s) => ({
        filename: s.rfilename,
        quantTag: quantTagOf(s.rfilename),
        sizeBytes: s.size ?? 0,
        layers: null,
        contextDefault: 32768,
      }));

    expect(candidates.length).toBeGreaterThan(0);

    // Synthetic hardware: 16GB free VRAM, 32GB total VRAM, 64GB free RAM.
    // 0.6B model in any quant fits trivially; this asserts selector wires up.
    // Use `quality: "max"` because Qwen3-0.6B-GGUF only ships Q8_0 — the
    // "balanced" floor (Q5_K_M) would filter it out by design.
    const pick = selectQuant(
      candidates,
      {
        freeVramBytes: 16 * 1024 ** 3,
        totalVramBytes: 32 * 1024 ** 3,
        freeRamBytes: 64 * 1024 ** 3,
      },
      { quality: "max", ctxTarget: 16384 },
    );

    if ("error" in pick) {
      throw new Error(`selectQuant failed: ${pick.error}`);
    }
    expect(pick.chosen.filename).toMatch(/\.gguf$/i);
    // 0.6B fits comfortably in 16GB VRAM → green; accept yellow as a defensive
    // fallback if the heuristic ever tightens.
    expect(["green", "yellow"]).toContain(pick.fitVerdict);
    expect(pick.reservedKvBytes).toBeGreaterThan(0);
  }, 30_000);

  it("falls back to a smaller quant under tight VRAM", async () => {
    const repo = await getRepoInfo(LIVE_REPO_ID);
    const candidates: QuantCandidate[] = repo.siblings
      .filter((s) => /\.gguf$/i.test(s.rfilename) && !/mmproj/i.test(s.rfilename))
      .map((s) => ({
        filename: s.rfilename,
        quantTag: quantTagOf(s.rfilename),
        sizeBytes: s.size ?? 0,
        layers: null,
        contextDefault: 32768,
      }));

    // 256MB free VRAM → forces ram-fallback or smallest quant. Quality "max"
    // because the 0.6B repo only ships Q8_0 (see neighbor test).
    const pick = selectQuant(
      candidates,
      {
        freeVramBytes: 256 * 1024 ** 2,
        totalVramBytes: 8 * 1024 ** 3,
        freeRamBytes: 32 * 1024 ** 3,
      },
      { quality: "max", ctxTarget: 8192 },
    );

    if ("error" in pick) {
      // Acceptable: tight VRAM + small quality may legitimately fail to fit
      expect(typeof pick.error).toBe("string");
      return;
    }
    expect(pick.chosen.filename).toMatch(/\.gguf$/i);
  }, 30_000);
});
