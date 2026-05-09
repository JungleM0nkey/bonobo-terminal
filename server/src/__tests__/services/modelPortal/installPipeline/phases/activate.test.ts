import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

const swapMock = mock(async (_id: string) => undefined);

// Mutable view of llamaManager state so each test can simulate "already
// active" vs "stopped" without re-mocking the module.
const managerState = {
  status: "stopped" as "running" | "stopped" | "starting" | "stopping" | "error",
  activePresetId: null as string | null,
};

mock.module("../../../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: {
    swap: swapMock,
    get status() {
      return managerState.status;
    },
    getConfig: () => ({ activePresetId: managerState.activePresetId }),
  },
}));

import { activatePhase } from "../../../../../services/modelPortal/installPipeline/phases/activate.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  swapMock.mockClear();
  managerState.status = "stopped";
  managerState.activePresetId = null;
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

describe("activatePhase", () => {
  test("calls llamaManager.swap and advances when not active", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(swapMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("idempotent: skips swap when target preset is already running", async () => {
    // Bench phase already swapped to hf-x-q5 before measuring; activate should
    // not re-trigger a router /models/load (or stop+restart in single-mode).
    managerState.status = "running";
    managerState.activePresetId = "hf-x-q5";
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(swapMock).not.toHaveBeenCalled();
  });

  test("active preset matches but manager not running → still swaps", async () => {
    // Defensive: if the manager somehow died between bench and activate, we
    // need to actually bring it back up.
    managerState.status = "error";
    managerState.activePresetId = "hf-x-q5";
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    expect(swapMock).toHaveBeenCalledWith("hf-x-q5");
  });

  test("swap throws → fail", async () => {
    swapMock.mockImplementationOnce(async () => {
      throw new Error("router not ready");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await activatePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("fail");
  });
});
