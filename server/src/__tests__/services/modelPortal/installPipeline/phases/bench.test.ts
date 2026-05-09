import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

// Track call ordering across the swap and speed-test mocks so we can assert
// bench swaps BEFORE measuring. Without that ordering, the speed test fires
// against whatever was previously loaded and tune ends up writing overrides
// for the wrong model.
const callOrder: string[] = [];

const swapMock = mock(async (id: string) => {
  callOrder.push(`swap:${id}`);
});

const speedMock = mock(async (id?: string) => {
  callOrder.push(`speed:${id ?? "<none>"}`);
  return {
    id: 1,
    presetId: id ?? "p",
    presetLabel: "P",
    tokensPerSecond: 47.3,
    ttftMs: 250,
    completionTokens: 100,
    promptTokens: 10,
    totalMs: 2200,
    configSnapshot: {},
    createdAt: "now",
  };
});

mock.module("../../../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: { swap: swapMock },
}));
mock.module("../../../../../services/stores/speedTestService.js", () => ({
  executeSpeedTest: speedMock,
}));

import { benchPhase } from "../../../../../services/modelPortal/installPipeline/phases/bench.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  swapMock.mockClear();
  speedMock.mockClear();
  callOrder.length = 0;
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

describe("benchPhase", () => {
  test("swaps to the target preset BEFORE measuring, then advances with speedTps", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.speedTps).toBe(47.3);
    expect(swapMock).toHaveBeenCalledWith("hf-x-q5");
    expect(speedMock).toHaveBeenCalledWith("hf-x-q5");
    // The ordering is the whole point of this fix.
    expect(callOrder).toEqual(["swap:hf-x-q5", "speed:hf-x-q5"]);
  });

  test("swap throws → fail, speed test never runs", async () => {
    swapMock.mockImplementationOnce(async () => {
      throw new Error("router not ready");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
    expect(speedMock).not.toHaveBeenCalled();
  });

  test("speedtest throws → fail", async () => {
    speedMock.mockImplementationOnce(async () => {
      throw new Error("port busy");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
    expect(swapMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("aborted between swap and speed test → halt", async () => {
    const ctrl = new AbortController();
    swapMock.mockImplementationOnce(async () => {
      callOrder.push("swap:hf-x-q5");
      ctrl.abort();
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), ctrl.signal);
    expect(result.kind).toBe("halt");
    expect(speedMock).not.toHaveBeenCalled();
  });
});
