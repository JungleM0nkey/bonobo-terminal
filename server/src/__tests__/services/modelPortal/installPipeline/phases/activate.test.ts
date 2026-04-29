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
mock.module("../../../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: { swap: swapMock },
}));

import { activatePhase } from "../../../../../services/modelPortal/installPipeline/phases/activate.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  swapMock.mockClear();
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
  test("calls llamaManager.swap and advances", async () => {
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
