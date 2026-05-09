import { describe, expect, test, beforeEach, mock } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import type { PipelineCtx } from "../../../../../services/modelPortal/installPipeline/types.js";

mock.module("../../../../../config/modelPresets.js", () => ({
  findPreset: (id: string) => ({ id, name: id }),
  getAllPresetsIncludingHF: () => [],
  resolveApiKey: () => undefined,
  isNativeToolCalling: () => false,
}));
mock.module("../../../../../config/presetOverrides.js", () => ({
  resolvePreset: (id: string) => ({ id, name: id }),
  mergeOverridesFor: mock(() => undefined),
}));

const runAutoTuneMock = mock(async () => ({
  suggestions: { gpuLayers: 32 },
  reasoning: { gpuLayers: "fits" },
  summary: "set gpuLayers=32 for full GPU offload",
  raw: "{}",
  currentConfig: {},
  remoteModel: "synthetic",
}));
mock.module("../../../../../services/llama/tuning/autoTuneService.js", () => ({
  runAutoTune: runAutoTuneMock,
}));

type Brain = { preset: { id: string; remote: boolean; apiKeyEnv: string }; apiKey: string };
const pickBrainMock = mock((): Brain | null => ({
  preset: { id: "synthetic-default", remote: true, apiKeyEnv: "SYN_KEY" },
  apiKey: "fake",
}));
mock.module("../../../../../services/modelPortal/installPipeline/phases/autotuneBrain.js", () => ({
  pickTuningBrain: pickBrainMock,
}));

import { autotunePhase } from "../../../../../services/modelPortal/installPipeline/phases/autotune.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  runAutoTuneMock.mockClear();
  pickBrainMock.mockClear();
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

describe("autotunePhase", () => {
  test("calls runAutoTune and persists summary", async () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.tuneSummary).toContain("set gpuLayers=32");
  });

  test("no tuning brain → advance with skipped summary", async () => {
    pickBrainMock.mockImplementationOnce(() => null);
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.tuneSummary).toMatch(/skipped/i);
  });

  test("runAutoTune throws → advance with failure summary", async () => {
    runAutoTuneMock.mockImplementationOnce(async () => {
      throw new Error("remote down");
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { presetId: "hf-x-q5" });
    const result = await autotunePhase(ctx(id), new AbortController().signal);
    expect(result.kind).toBe("advance");
    if (result.kind !== "advance") return;
    expect(result.patch?.tuneSummary).toMatch(/failed|error/i);
  });
});
