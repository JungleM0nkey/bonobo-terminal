import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const startMock = mock(async (_input: unknown) => ({
  bundleId: "bundle-1",
  downloadIds: ["dl-1"],
  mmprojPrompt: false,
}));
const getBundleMock = mock((_id: string) => ({
  bundleId: "bundle-1",
  status: "complete" as "complete" | "downloading" | "verifying" | "error",
  sizeBytes: 5_000_000_000,
  parts: [{ size: 5_000_000_000 }] as Array<{ size?: number }>,
}));
const finalizeMock = mock(async (_id: string) => ({
  presetId: "hf-qwen-x-q5",
  repoId: "Qwen/X-GGUF",
  filename: "X-Q5.gguf",
}));
const cancelMock = mock(async (_id: string) => true);

mock.module("../../../../../services/modelPortal/download.js", () => ({
  startModelDownload: startMock,
  getBundle: getBundleMock,
  finalizeBundle: finalizeMock,
  cancelBundle: cancelMock,
}));

import { downloadPhase } from "../../../../../services/modelPortal/installPipeline/phases/download.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  startMock.mockClear();
  getBundleMock.mockClear();
  finalizeMock.mockClear();
  cancelMock.mockClear();
  // reset to default complete
  getBundleMock.mockImplementation(() => ({
    bundleId: "bundle-1",
    status: "complete",
    sizeBytes: 5_000_000_000,
    parts: [{ size: 5_000_000_000 }],
  }));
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

describe("downloadPhase", () => {
  test("happy path: enqueues, polls, finalizes, returns presetId in patch", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });
    const result = await downloadPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.presetId).toBe("hf-qwen-x-q5");
    expect(finalizeMock).toHaveBeenCalledWith("bundle-1");
  });

  test("cancel mid-download → cancelBundle and halt", async () => {
    getBundleMock.mockImplementation(() => ({
      bundleId: "bundle-1",
      status: "downloading",
      sizeBytes: 5_000_000_000,
      parts: [{ size: 0 }],
    }));
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });
    const ac = new AbortController();
    const promise = downloadPhase(ctx(id), ac.signal);
    setTimeout(() => ac.abort(), 50);
    const result = await promise;
    expect(result.kind).toBe("halt");
    if (result.kind === "halt") expect(result.reason).toBe("cancelled");
    expect(cancelMock).toHaveBeenCalledWith("bundle-1");
  });

  test("startModelDownload throws → fail", async () => {
    startMock.mockImplementationOnce(async () => {
      throw new Error("HF 401 gated");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });
    const result = await downloadPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
