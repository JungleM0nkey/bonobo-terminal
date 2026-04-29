import { describe, expect, test, beforeEach, mock } from "bun:test";

const runAutoTuneMock = mock(async () => ({
  suggestions: { gpuLayers: 32 },
  summary: "tuned",
  reasoning: {},
  raw: "",
  currentConfig: {},
  remoteModel: "synthetic",
}));
mock.module("../../../services/llama/tuning/autoTuneService.js", () => ({
  runAutoTune: runAutoTuneMock,
  AutoTuneError: class AutoTuneError extends Error {},
  TUNABLE_PARAMS: [],
  buildAutoTunePrompt: () => "",
}));

const mergeMock = mock((_id: string, _vals: object) => undefined);
mock.module("../../../config/presetOverrides.js", () => ({
  resolvePreset: (id: string) => ({ id }),
  mergeOverridesFor: mergeMock,
  // Comprehensive surface.
  loadOverrides: () => ({}),
  saveOverrides: () => undefined,
  getOverridesFor: () => ({}),
  setOverridesFor: () => undefined,
  clearOverridesFor: () => undefined,
  validateOverrides: () => true,
  getActivePresetId: () => null,
  setActivePresetId: () => undefined,
}));

mock.module("../../../config/modelPresets.js", () => ({
  findPreset: (id: string) => ({ id }),
  getAllPresetsIncludingHF: () => [],
  resolveApiKey: () => undefined,
  isNativeToolCalling: () => false,
  // Comprehensive surface to avoid sibling-test cross-contamination.
  reloadHFPresets: () => undefined,
  getHFPresets: () => [],
  MODEL_PRESETS: [],
  ALL_PRESETS: [],
  DEFAULT_PRESET_ID: "stub",
  presetToArgs: () => [],
  generateRouterPresetIni: () => "",
  routerModeArgs: () => [],
}));

mock.module("../../../services/modelPortal/installPipeline/phases/autotuneBrain.js", () => ({
  pickTuningBrain: () => ({
    preset: { id: "syn", remote: true, apiKeyEnv: "K" },
    apiKey: "x",
  }),
}));

const registerToolMock = mock((_n: string, _f: unknown) => undefined);
mock.module("../../../services/tools/toolExecutor.js", () => ({
  registerTool: registerToolMock,
}));

beforeEach(() => {
  runAutoTuneMock.mockClear();
  mergeMock.mockClear();
  registerToolMock.mockClear();
});

type ToolFn = (a: Record<string, unknown>) => Promise<string>;
let cached: ToolFn | null = null;
async function loadTool(): Promise<ToolFn> {
  if (cached) return cached;
  await import("../../../tools/models/autoTunePreset.js");
  const call = registerToolMock.mock.calls.find((c) => c[0] === "auto_tune_preset");
  if (!call) throw new Error("not registered");
  cached = call[1] as ToolFn;
  return cached;
}

describe("auto_tune_preset", () => {
  test("registers + tunes + merges overrides", async () => {
    const fn = await loadTool();
    const r = JSON.parse(await fn({ presetId: "hf-x-q5" }));
    expect(r.summary).toBe("tuned");
    expect(mergeMock).toHaveBeenCalledWith("hf-x-q5", { gpuLayers: 32 });
  });
});
