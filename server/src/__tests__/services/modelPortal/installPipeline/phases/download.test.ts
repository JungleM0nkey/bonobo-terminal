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

// The route subscriber in routes/models/catalog/models.ts owns the group
// finalize / cancel paths. By the time the pipeline observes a terminal
// state, the group has been evicted from the in-memory map. These mocks
// model the new coordinator API: getGroup either returns a snapshot with
// memberIds or undefined post-eviction; getDownload returns per-member
// downloaded/total; cancelGroup is what the abort path calls.
type GroupSnapshot = { id: string; memberIds: string[] };
type EntrySnapshot = { downloaded: number; total: number };

let groupSnapshot: GroupSnapshot | undefined;
const memberEntries = new Map<string, EntrySnapshot>();

const startMock = mock(async (_input: unknown) => ({
  bundleId: "bundle-1",
  downloadIds: ["dl-1"],
  mmprojPrompt: false,
}));
const getGroupMock = mock((_id: string) => groupSnapshot);
const getDownloadMock = mock((id: string) => memberEntries.get(id) ?? null);
const cancelGroupMock = mock(async (_id: string) => true);

mock.module("../../../../../services/modelPortal/download.js", () => ({
  startModelDownload: startMock,
}));

mock.module("../../../../../services/downloadCoordinator/index.js", () => ({
  downloadCoordinator: {
    getGroup: getGroupMock,
    getDownload: getDownloadMock,
    cancelGroup: cancelGroupMock,
  },
}));

import { downloadPhase } from "../../../../../services/modelPortal/installPipeline/phases/download.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  startMock.mockClear();
  getGroupMock.mockClear();
  getDownloadMock.mockClear();
  cancelGroupMock.mockClear();
  groupSnapshot = { id: "bundle-1", memberIds: ["dl-1"] };
  memberEntries.clear();
  memberEntries.set("dl-1", { downloaded: 0, total: 5_000_000_000 });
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
  test("event-driven completion: download.complete resolves to advance even after group eviction", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidateRepo: "Qwen/X-GGUF",
      chosenFile: "X-Q5.gguf",
      chosenBytes: 5_000_000_000,
    });

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    // Simulate the route subscriber: post-processor succeeds, group is evicted,
    // and download.complete fires.
    setTimeout(() => {
      groupSnapshot = undefined;
      modelPortalEvents.emit("download.complete", {
        bundleId: "bundle-1",
        installedModel: { presetId: "hf-qwen-x-q5" },
      });
    }, 50);

    const result = await promise;
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.presetId).toBe("hf-qwen-x-q5");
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
      groupSnapshot = undefined;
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
      groupSnapshot = undefined;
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

  test("cancel mid-download → cancelGroup and halt", async () => {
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
    expect(cancelGroupMock).toHaveBeenCalledWith("bundle-1");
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

    memberEntries.set("dl-1", { downloaded: 250, total: 1000 });

    const promise = downloadPhase(ctx(id), new AbortController().signal);

    // Bump progress, then complete.
    setTimeout(() => {
      memberEntries.set("dl-1", { downloaded: 750, total: 1000 });
    }, 60);
    setTimeout(() => {
      groupSnapshot = undefined;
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
