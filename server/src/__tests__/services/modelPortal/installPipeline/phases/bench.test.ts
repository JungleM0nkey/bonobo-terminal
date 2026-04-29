import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const speedMock = mock(async (_id?: string) => ({
  id: 1,
  presetId: "p",
  presetLabel: "P",
  tokensPerSecond: 47.3,
  ttftMs: 250,
  completionTokens: 100,
  promptTokens: 10,
  totalMs: 2200,
  configSnapshot: {},
  createdAt: "now",
}));
mock.module("../../../../../services/stores/speedTestService.js", () => ({
  executeSpeedTest: speedMock,
}));

import { benchPhase } from "../../../../../services/modelPortal/installPipeline/phases/bench.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  speedMock.mockClear();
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
  test("returns advance with speedTps in patch", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.speedTps).toBe(47.3);
    expect(speedMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("speedtest throws → fail", async () => {
    speedMock.mockImplementationOnce(async () => {
      throw new Error("port busy");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await benchPhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
