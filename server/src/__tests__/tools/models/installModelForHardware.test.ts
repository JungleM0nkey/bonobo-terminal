import { describe, expect, test, beforeEach, mock } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  upsertInstalledModel,
} from "../../../services/stores/modelPortalStore.js";
import type { InstalledModel } from "../../../types/modelPortal.js";

const startPipelineMock = mock(async (_id: string) => undefined);
const createMock = mock((_input: object) => "run-id-1");
type StubRun = {
  id: string; createdAt: number; updatedAt: number;
  status: string;
  query: string; quality: string; ctxTarget: number;
  presetId: string | null;
  chosenFile: string | null; chosenBytes: number | null;
  speedTps: number | null; tuneSummary: string | null;
  candidates: unknown[] | null;
  candidateRepo: string | null;
  failedPhase: string | null;
  errorMessage: string | null; errorStack: string | null;
  bytesTotal: number | null; bytesDone: number | null;
};

const getMock = mock((_id: string): StubRun => ({
  id: "run-id-1",
  createdAt: 0, updatedAt: 0,
  status: "done",
  query: "x", quality: "balanced", ctxTarget: 16384,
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

// NOTE: we intentionally do NOT mock.module modelPortalStore — that would
// corrupt sibling tests in the same bun:test process (the store is a stateful
// SQLite singleton). Instead we use the real store with an isolated test DB
// via __setDbPathForTest, and seed real rows with upsertInstalledModel.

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
  // Reset implementations so leaked mockImplementationOnce queues from prior
  // tests don't poison the next case (bun:test mockClear keeps them).
  isActiveMock.mockImplementation(() => false);
  getActiveMock.mockImplementation((): string | null => null);
  // Fresh isolated SQLite per test — installed_models starts empty.
  const dir = mkdtempSync(join(tmpdir(), "imfh-"));
  __setDbPathForTest(join(dir, "test.db"));
});

function fixture(overrides: Partial<InstalledModel> = {}): InstalledModel {
  return {
    repoId: "Qwen/Qwen3-0.6B-GGUF",
    filename: "Qwen3-0.6B-Q5_K_M.gguf",
    presetId: "hf-qwen3-0.6b-q5km",
    modelPath: "/models/qwen3-0.6b/Qwen3-0.6B-Q5_K_M.gguf",
    commitSha: "a".repeat(40),
    blobSha256: "b".repeat(64),
    sizeBytes: 500_000_000,
    mmprojPath: null,
    splitParts: null,
    ggufMetadata: {
      architecture: "qwen3",
      contextLength: 32768,
      parameterCount: 600_000_000,
      chatTemplate: null,
      quantization: "Q5_K_M",
      hasVision: false,
    },
    installedAt: 1_700_000_000_000,
    lastCheckedAt: null,
    ...overrides,
  };
}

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

  test("already_installed: short-circuits when repoId+filename already in installed_models", async () => {
    upsertInstalledModel(fixture());
    const fn = await loadTool();
    const raw = await fn({
      query: "qwen3 0.6b",
      repoId: "Qwen/Qwen3-0.6B-GGUF",
      filename: "Qwen3-0.6B-Q5_K_M.gguf",
    });
    const result = JSON.parse(raw);
    expect(result.status).toBe("already_installed");
    expect(result.presetId).toBe("hf-qwen3-0.6b-q5km");
    expect(result.modelPath).toBe("/models/qwen3-0.6b/Qwen3-0.6B-Q5_K_M.gguf");
    expect(result.runId).toBeNull();
    expect(createMock).not.toHaveBeenCalled();
    expect(startPipelineMock).not.toHaveBeenCalled();
  });

  test("already_installed: short-circuits when repoId alone matches a single row", async () => {
    upsertInstalledModel(fixture());
    upsertInstalledModel(fixture({
      repoId: "OtherOrg/Other-GGUF",
      filename: "x.gguf",
      presetId: "hf-other",
      modelPath: "/models/other/x.gguf",
    }));
    const fn = await loadTool();
    const raw = await fn({ query: "qwen3 0.6b", repoId: "Qwen/Qwen3-0.6B-GGUF" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("already_installed");
    expect(result.repoId).toBe("Qwen/Qwen3-0.6B-GGUF");
    expect(createMock).not.toHaveBeenCalled();
  });

  test("already_installed: does NOT short-circuit when repoId has multiple rows and filename is omitted", async () => {
    upsertInstalledModel(fixture({ filename: "a.gguf", blobSha256: "1".repeat(64) }));
    upsertInstalledModel(fixture({ filename: "b.gguf", blobSha256: "2".repeat(64) }));
    const fn = await loadTool();
    const raw = await fn({ query: "qwen3 0.6b", repoId: "Qwen/Qwen3-0.6B-GGUF" });
    const result = JSON.parse(raw);
    // Falls through to normal pipeline path → "done" via the default getMock.
    expect(result.status).toBe("done");
    expect(createMock).toHaveBeenCalled();
  });

  test("already_installed: skipped when repoId is not provided (query-only call)", async () => {
    // Even with an installed row, the guard requires an explicit repoId.
    upsertInstalledModel(fixture());
    const fn = await loadTool();
    const raw = await fn({ query: "qwen3 0.6b" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("done");
    expect(createMock).toHaveBeenCalled();
  });

  test("busy still wins when target is in flight and nothing is installed yet", async () => {
    // installed_models is empty for this run (fresh DB per beforeEach), so the
    // already_installed guard does not match and the busy path is reachable.
    isActiveMock.mockImplementationOnce(() => true);
    getActiveMock.mockImplementationOnce((): string | null => "active-run-9");
    const fn = await loadTool();
    const raw = await fn({ query: "y", repoId: "Qwen/Qwen3-0.6B-GGUF" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("busy");
    expect(result.activeRunId).toBe("active-run-9");
    expect(createMock).not.toHaveBeenCalled();
  });

  test("rejects when neither query nor repoId is provided", async () => {
    const fn = await loadTool();
    expect(fn({})).rejects.toThrow(/either 'query'.*or 'repoId'/);
    expect(createMock).not.toHaveBeenCalled();
  });

  test("accepts repoId without query and synthesizes query from repo name", async () => {
    const fn = await loadTool();
    const raw = await fn({ repoId: "unsloth/Qwen3.6-35B-A3B-GGUF" });
    const result = JSON.parse(raw);
    expect(result.status).toBe("done");
    expect(createMock).toHaveBeenCalled();
    const input = createMock.mock.calls[0]![0] as { query: string };
    expect(input.query).toBe("Qwen3.6-35B-A3B-GGUF");
  });

  test("rejects empty-string query when repoId is also missing", async () => {
    const fn = await loadTool();
    expect(fn({ query: "" })).rejects.toThrow(/either 'query'.*or 'repoId'/);
    expect(createMock).not.toHaveBeenCalled();
  });

  test("awaiting_clarification returns candidates", async () => {
    getMock.mockImplementationOnce((_id: string): StubRun => ({
      id: "run-id-1",
      createdAt: 0, updatedAt: 0,
      status: "awaiting_clarification",
      query: "x", quality: "balanced", ctxTarget: 16384,
      presetId: null,
      candidates: [
        { repoId: "Qwen/A", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
        { repoId: "unsloth/B", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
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
