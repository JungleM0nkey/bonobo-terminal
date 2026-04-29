import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const GB = 1024 ** 3;

const repoMock = mock(async (_id: string) => ({
  id: "Qwen/Qwen3.6-8B-Instruct-GGUF",
  author: "Qwen",
  downloads: 0,
  likes: 0,
  tags: [],
  lastModified: "",
  gated: false as const,
  sha: "abc",
  siblings: [
    { rfilename: "Qwen3.6-8B-Instruct-Q5_K_M.gguf", size: 5.7 * GB },
    { rfilename: "Qwen3.6-8B-Instruct-Q4_K_M.gguf", size: 4.9 * GB },
    { rfilename: "Qwen3.6-8B-Instruct-Q3_K_M.gguf", size: 4.0 * GB },
  ],
}));
mock.module("../../../../../services/modelPortal/hf/repo.js", () => ({
  getRepoInfo: repoMock,
}));

const collectMock = mock(async () => ({
  label: "local",
  collectedAt: Date.now(),
  gpu: {
    name: "test", vramUsedMB: 0, vramTotalMB: 16 * 1024,
    utilPercent: 0, tempC: 0,
  },
  memory: { usedBytes: 0, totalBytes: 32 * GB, usedPercent: 0 },
}));
mock.module("../../../../../services/metrics/resourceCollector.js", () => ({
  collectLocal: collectMock,
}));

import { selectQuantPhase } from "../../../../../services/modelPortal/installPipeline/phases/selectQuantPhase.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  repoMock.mockClear();
  collectMock.mockClear();
});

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

describe("selectQuantPhase", () => {
  test("happy path: returns advance with chosenFile + chosenBytes patch", async () => {
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.chosenFile).toBe("Qwen3.6-8B-Instruct-Q5_K_M.gguf");
    expect(result.patch?.chosenBytes).toBeGreaterThan(0);
  });

  test("none_fit on tiny GPU + tiny RAM → fail", async () => {
    collectMock.mockImplementation(async () => ({
      label: "local",
      collectedAt: Date.now(),
      gpu: { name: "t", vramUsedMB: 0, vramTotalMB: 1024, utilPercent: 0, tempC: 0 },
      memory: { usedBytes: 0, totalBytes: 1 * GB, usedPercent: 0 },
    }));
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "Qwen/Qwen3.6-8B-Instruct-GGUF" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });

  test("repo with no GGUFs → fail", async () => {
    repoMock.mockImplementation(async () => ({
      id: "fake/repo",
      author: "fake",
      downloads: 0, likes: 0, tags: [], lastModified: "",
      gated: false as const,
      sha: "abc",
      siblings: [{ rfilename: "config.json", size: 100 }],
    }));
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 16384 });
    patchInstallRun(id, { candidateRepo: "fake/repo" });
    const result = await selectQuantPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
