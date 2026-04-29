import { describe, expect, test, beforeEach, mock } from "bun:test";

const startPipelineMock = mock(async (_id: string) => undefined);
const createMock = mock((_input: object) => "run-id-1");
const getMock = mock((_id: string) => ({
  id: "run-id-1",
  createdAt: 0, updatedAt: 0,
  status: "done" as const,
  query: "x", quality: "balanced" as const, ctxTarget: 16384,
  presetId: "hf-x-q5",
  chosenFile: "X-Q5.gguf",
  chosenBytes: 5_000_000_000,
  speedTps: 47.3,
  tuneSummary: "set gpuLayers=32",
  candidates: null,
  candidateRepo: "Qwen/X-GGUF",
  failedPhase: null,
  errorMessage: null,
  errorStack: null,
  bytesTotal: 5_000_000_000,
  bytesDone: 5_000_000_000,
}));
const isActiveMock = mock(() => false);
const getActiveMock = mock((): string | null => null);

mock.module("../../../services/modelPortal/installPipeline/index.js", () => ({
  startPipeline: startPipelineMock,
  createInstallRun: createMock,
  getInstallRun: getMock,
  isPipelineActive: isActiveMock,
  getActiveRunId: getActiveMock,
  // Re-exports preserved for sibling tests that share the bun:test process.
  selectQuant: () => ({ error: "no_candidates" }),
  listInstallRuns: () => [],
  listActiveInstallRuns: () => [],
  resumeOrphans: async () => undefined,
  cancelPipeline: () => false,
  installPipelineEvents: { on: () => undefined, off: () => undefined, emit: () => undefined },
}));

// NOTE: we do NOT mock installRunsDb here. The tool imports `patchInstallRun`
// from it directly, but in this test the runId is never persisted in the
// real DB (createInstallRun is mocked above to return "run-id-1"), so any
// patchInstallRun call is a no-op against a non-existent row. Mocking the
// store module would corrupt sibling pipeline tests that share the bun:test
// process — they rely on test-seam exports like __setInstallRunsDbForTest.

const registerToolMock = mock((_name: string, _fn: unknown) => undefined);
mock.module("../../../services/tools/toolExecutor.js", () => ({
  registerTool: registerToolMock,
}));

beforeEach(() => {
  startPipelineMock.mockClear();
  createMock.mockClear();
  getMock.mockClear();
  isActiveMock.mockClear();
  getActiveMock.mockClear();
  registerToolMock.mockClear();
});

type ToolFn = (args: Record<string, unknown>) => Promise<string>;

let cachedFn: ToolFn | null = null;
async function loadTool(): Promise<ToolFn> {
  if (cachedFn) return cachedFn;
  await import("../../../tools/models/installModelForHardware.js");
  const call = registerToolMock.mock.calls.find((c) => c[0] === "install_model_for_hardware");
  if (!call) throw new Error("install_model_for_hardware not registered");
  cachedFn = call[1] as ToolFn;
  return cachedFn;
}

describe("install_model_for_hardware tool", () => {
  test("registers under the right name", async () => {
    await loadTool();
    const names = registerToolMock.mock.calls.map((c) => c[0] as string);
    expect(names).toContain("install_model_for_hardware");
  });

  test("happy path: returns done status with presetId", async () => {
    const fn = await loadTool();
    const raw = await fn({ query: "qwen3.6 8b instruct" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("done");
    expect(result.presetId).toBe("hf-x-q5");
    expect(result.speedTps).toBe(47.3);
  });

  test("busy: returns busy status without starting a new run", async () => {
    isActiveMock.mockImplementationOnce(() => true);
    getActiveMock.mockImplementationOnce((): string | null => "active-run-9");
    const fn = await loadTool();
    const raw = await fn({ query: "y" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("busy");
    expect(result.activeRunId).toBe("active-run-9");
    expect(createMock).not.toHaveBeenCalled();
  });

  test("awaiting_clarification returns candidates", async () => {
    getMock.mockImplementationOnce((_id: string) => ({
      id: "run-id-1",
      createdAt: 0, updatedAt: 0,
      status: "awaiting_clarification" as const,
      query: "x", quality: "balanced" as const, ctxTarget: 16384,
      presetId: null,
      candidates: [
        { repoId: "Qwen/A", trustTier: "official" as const, variant: "Instruct", paramsB: 8, fitsAtAll: true },
        { repoId: "unsloth/B", trustTier: "trusted-requanter" as const, variant: "Instruct", paramsB: 8, fitsAtAll: true },
      ],
      candidateRepo: null,
      chosenFile: null, chosenBytes: null,
      speedTps: null, tuneSummary: null,
      failedPhase: null, errorMessage: null, errorStack: null,
      bytesTotal: null, bytesDone: null,
    }));
    const fn = await loadTool();
    const raw = await fn({ query: "qwen3.6" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("awaiting_clarification");
    expect(result.candidates).toHaveLength(2);
  });
});
