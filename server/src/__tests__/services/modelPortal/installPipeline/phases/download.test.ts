import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";
import { modelPortalEvents } from "../../../../../services/modelPortal/events.js";

// The route subscriber in routes/models/catalog/models.ts owns finalizeBundle
// and cancelBundle. By the time the pipeline observes a terminal state, the
// bundle has been evicted from the in-memory map. These mocks model that:
// getBundle either returns a "downloading" snapshot or undefined post-eviction;
// finalize is never called by the phase under the new contract.
type BundleSnapshot = {
  bundleId: string;
  status: "downloading" | "verifying" | "complete" | "error";
  sizeBytes: number;
  parts: Array<{ size?: number }>;
};

let bundleSnapshot: BundleSnapshot | undefined;

const startMock = mock(async (_input: unknown) => ({
  bundleId: "bundle-1",
  downloadIds: ["dl-1"],
  mmprojPrompt: false,
}));
const getBundleMock = mock((_id: string) => bundleSnapshot);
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
  bundleSnapshot = {
    bundleId: "bundle-1",
    status: "downloading",
    sizeBytes: 5_000_000_000,
    parts: [{ size: 0 }],
  };
  // Strip any leftover listeners between tests so the bundleId-filtered
  // handlers from one test don't see emissions from another.
  modelPortalEvents.removeAllListeners("download.complete");
  modelPortalEvents.removeAllListeners("download.error");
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
  test("event-driven completion: download.complete resolves to advance even after bundle eviction", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    // Simulate the route subscriber: finalize succeeds, bundle is evicted,
    // and download.complete fires. This mirrors the production sequence in
    // services/modelPortal/download.ts:379-385 — status flip, event emit,
    // then `bundles.delete` in the finally.
    setTimeout(() => {
      bundleSnapshot = undefined;
      modelPortalEvents.emit("download.complete", {
        bundleId: "bundle-1",
        installedModel: { presetId: "hf-qwen-x-q5" },
      });
    }, 50);

    const result = await promise;
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.presetId).toBe("hf-qwen-x-q5");
    // Phase no longer drives finalize itself — the route subscriber owns it.
    expect(finalizeMock).not.toHaveBeenCalled();
  });

  test("event-driven failure: download.error resolves to fail with the underlying error", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    setTimeout(() => {
      bundleSnapshot = undefined;
      modelPortalEvents.emit("download.error", {
        bundleId: "bundle-1",
        downloadId: "dl-1",
        filename: "X-Q5.gguf",
        error: "HF returned 503",
        retriable: true,
      });
    }, 50);

    const result = await promise;
    expect(result.kind).toBe("fail");
    if (result.kind !== "fail") return;
    expect(result.error.message).toContain("HF returned 503");
  });

  test("ignores events for other bundleIds", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    // Foreign bundle event — must not resolve our phase.
    setTimeout(() => {
      modelPortalEvents.emit("download.complete", {
        bundleId: "other-bundle",
        installedModel: { presetId: "hf-other" },
      });
    }, 30);
    // Then our real completion.
    setTimeout(() => {
      bundleSnapshot = undefined;
      modelPortalEvents.emit("download.complete", {
        bundleId: "bundle-1",
        installedModel: { presetId: "hf-qwen-x-q5" },
      });
    }, 80);

    const result = await promise;
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.presetId).toBe("hf-qwen-x-q5");
  });

  test("cancel mid-download → cancelBundle and halt", async () => {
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

  test("startModelDownload throws → fail (no listeners leaked)", async () => {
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
    expect(modelPortalEvents.listenerCount("download.complete")).toBe(0);
    expect(modelPortalEvents.listenerCount("download.error")).toBe(0);
  });

  test("progress patches: ctx.patch is called with bytesDone/bytesTotal while downloading", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });

    bundleSnapshot = {
      bundleId: "bundle-1",
      status: "downloading",
      sizeBytes: 1000,
      parts: [{ size: 250 }],
    };

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    // Bump progress, then complete.
    setTimeout(() => {
      bundleSnapshot = {
        bundleId: "bundle-1",
        status: "downloading",
        sizeBytes: 1000,
        parts: [{ size: 750 }],
      };
    }, 60);
    setTimeout(() => {
      bundleSnapshot = undefined;
      modelPortalEvents.emit("download.complete", {
        bundleId: "bundle-1",
        installedModel: { presetId: "hf-qwen-x-q5" },
      });
    }, 130);

    const result = await promise;
    expect(result.kind).toBe("advance");
    const run = getInstallRun(id)!;
    expect(run.bytesTotal).toBe(1000);
    expect(run.bytesDone).toBeGreaterThan(0);
  });
});
