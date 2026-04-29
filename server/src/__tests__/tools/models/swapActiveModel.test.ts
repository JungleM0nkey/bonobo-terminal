import { describe, expect, test, beforeEach, mock } from "bun:test";

const swapMock = mock(async (_id: string) => undefined);
const getConfigMock = mock(() => ({ activePresetId: "old-preset" }));
mock.module("../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: { swap: swapMock, getConfig: getConfigMock },
}));

const registerToolMock = mock((_n: string, _f: unknown) => undefined);
mock.module("../../../services/tools/toolExecutor.js", () => ({
  registerTool: registerToolMock,
}));

beforeEach(() => {
  swapMock.mockClear();
  getConfigMock.mockClear();
  registerToolMock.mockClear();
});

type ToolFn = (a: Record<string, unknown>) => Promise<string>;
let cached: ToolFn | null = null;
async function loadTool(): Promise<ToolFn> {
  if (cached) return cached;
  await import("../../../tools/models/swapActiveModel.js");
  const call = registerToolMock.mock.calls.find((c) => c[0] === "swap_active_model");
  if (!call) throw new Error("not registered");
  cached = call[1] as ToolFn;
  return cached;
}

describe("swap_active_model", () => {
  test("calls swap and reports active preset", async () => {
    const fn = await loadTool();
    const r = JSON.parse(await fn({ presetId: "hf-new" }));
    expect(swapMock).toHaveBeenCalledWith("hf-new");
    expect(r.active.presetId).toBe("hf-new");
    expect(r.swappedFrom).toBe("old-preset");
  });
});
