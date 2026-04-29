import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const searchMock = mock(async (_opts: { q?: string }) => [] as Array<{
  id: string; author: string; downloads: number; likes: number;
  tags: string[]; lastModified: string; gated: boolean | "manual" | "auto";
  siblings: Array<{ rfilename: string; size?: number }>;
}>);
mock.module("../../../../../services/modelPortal/hf/search.js", () => ({
  searchModels: searchMock,
}));

import { resolveCandidate } from "../../../../../services/modelPortal/installPipeline/phases/resolveCandidate.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  searchMock.mockClear();
});

function makeResult(id: string, downloads = 1000) {
  return {
    id, author: id.split("/")[0]!, downloads, likes: 0,
    tags: [], lastModified: "", gated: false as const, siblings: [],
  };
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

describe("resolveCandidate", () => {
  test("candidateRepo already set → skips search and advances", async () => {
    const id = createInstallRun({ query: "qwen3.6 8b", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(searchMock).not.toHaveBeenCalled();
  });

  test("single official match → advance with candidateRepo in patch", async () => {
    searchMock.mockImplementation(async () => [
      makeResult("Qwen/Qwen3.6-8B-Instruct-GGUF", 12345),
      makeResult("Qwen/Qwen3.6-8B-Base-GGUF", 100),
    ]);
    const id = createInstallRun({ query: "qwen3.6 8b instruct", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.candidateRepo).toBe("Qwen/Qwen3.6-8B-Instruct-GGUF");
  });

  test("multiple ambiguous matches → halt with candidates in patch", async () => {
    // Two official Instruct variants prevent auto-pick.
    searchMock.mockImplementation(async () => [
      makeResult("Qwen/Qwen3.6-8B-Instruct-GGUF", 1000),
      makeResult("Qwen/Qwen3.6-8B-Instruct-AWQ-GGUF", 500),
      makeResult("unsloth/Qwen3.6-8B-Instruct-GGUF", 800),
    ]);
    const id = createInstallRun({ query: "qwen3.6 8b instruct", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("halt");
    if (result.kind !== "halt") return;
    expect(result.reason).toBe("awaiting_clarification");
    expect(result.patch?.candidates).toHaveLength(3);
  });

  test("zero matches → fail", async () => {
    searchMock.mockImplementation(async () => []);
    const id = createInstallRun({ query: "fake-xyz", quality: "balanced", ctxTarget: 16384 });
    const result = await resolveCandidate(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
