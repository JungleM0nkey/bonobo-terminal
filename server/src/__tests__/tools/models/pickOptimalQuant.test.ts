import { describe, expect, test, beforeEach, mock } from "bun:test";

const GB = 1024 ** 3;

const repoMock = mock(async () => ({
  id: "Qwen/X-GGUF",
  author: "Qwen",
  downloads: 0, likes: 0, tags: [], lastModified: "",
  gated: false as const,
  sha: "abc",
  siblings: [
    { rfilename: "X-Q5_K_M.gguf", size: 5.7 * GB },
    { rfilename: "X-Q4_K_M.gguf", size: 4.9 * GB },
  ],
}));
mock.module("../../../services/modelPortal/hf/repo.js", () => ({
  getRepoInfo: repoMock,
  getRepoTree: async () => [],
  resolveFile: async () => ({ url: "", commitSha: "", size: 0, sha256: "" }),
}));

// Re-import the real selectQuant to override any global mock from sibling
// test files that share the bun:test process.
import { selectQuant as realSelectQuant } from "../../../services/modelPortal/installPipeline/phases/selectQuant.js";
mock.module("../../../services/modelPortal/installPipeline/index.js", () => ({
  selectQuant: realSelectQuant,
}));

const collectMock = mock(async () => ({
  label: "local", collectedAt: 0,
  gpu: { name: "test", vramUsedMB: 0, vramTotalMB: 16 * 1024, utilPercent: 0, tempC: 0 },
  memory: { usedBytes: 0, totalBytes: 32 * GB, usedPercent: 0 },
}));
mock.module("../../../services/metrics/resourceCollector.js", () => ({ collectLocal: collectMock }));

const registerToolMock = mock((_n: string, _f: unknown) => undefined);
mock.module("../../../services/tools/toolExecutor.js", () => ({ registerTool: registerToolMock }));

beforeEach(() => {
  repoMock.mockClear();
  collectMock.mockClear();
  registerToolMock.mockClear();
});

type ToolFn = (a: Record<string, unknown>) => Promise<string>;
let cached: ToolFn | null = null;
async function loadTool(): Promise<ToolFn> {
  if (cached) return cached;
  await import("../../../tools/models/pickOptimalQuant.js");
  const call = registerToolMock.mock.calls.find((c) => c[0] === "pick_optimal_quant");
  if (!call) throw new Error("not registered");
  cached = call[1] as ToolFn;
  return cached;
}

describe("pick_optimal_quant tool", () => {
  test("returns chosen quant + alternatives", async () => {
    const fn = await loadTool();
    const r = JSON.parse(await fn({ repoId: "Qwen/X-GGUF" }));
    expect(r.chosen).toBeDefined();
    expect(r.chosen.quantTag).toBe("Q5_K_M");
    expect(r.hardware).toBeDefined();
  });
});
