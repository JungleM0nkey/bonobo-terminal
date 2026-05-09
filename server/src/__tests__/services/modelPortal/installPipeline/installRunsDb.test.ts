import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  listInstallRuns,
  patchInstallRun,
  listActiveInstallRuns,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";

describe("installRunsDb", () => {
  beforeEach(() => {
    __setInstallRunsDbForTest(new Database(":memory:"));
  });

  test("create + get round-trips all fields", () => {
    const id = createInstallRun({
      query: "qwen3.6 8b instruct",
      quality: "balanced",
      ctxTarget: 16384,
    });
    const row = getInstallRun(id);
    expect(row).not.toBeNull();
    expect(row!.id).toBe(id);
    expect(row!.status).toBe("pending");
    expect(row!.query).toBe("qwen3.6 8b instruct");
    expect(row!.quality).toBe("balanced");
    expect(row!.ctxTarget).toBe(16384);
    expect(row!.candidates).toBeNull();
    expect(row!.candidateRepo).toBeNull();
    expect(row!.bytesTotal).toBeNull();
  });

  test("patch updates fields and bumps updated_at", async () => {
    const id = createInstallRun({ query: "x", quality: "max", ctxTarget: 8192 });
    const before = getInstallRun(id)!;
    await new Promise((r) => setTimeout(r, 5));
    patchInstallRun(id, { status: "downloading", chosenFile: "model-Q5_K_M.gguf" });
    const after = getInstallRun(id)!;
    expect(after.status).toBe("downloading");
    expect(after.chosenFile).toBe("model-Q5_K_M.gguf");
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
  });

  test("candidates JSON column hydrates back into array", () => {
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, {
      candidates: [
        { repoId: "Qwen/Q-A", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
        { repoId: "unsloth/Q-B", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
      ],
    });
    const row = getInstallRun(id)!;
    expect(row.candidates).toHaveLength(2);
    expect(row.candidates![0].repoId).toBe("Qwen/Q-A");
    expect(row.candidates![1].trustTier).toBe("trusted-requanter");
  });

  test("listActiveInstallRuns returns only non-terminal rows", () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const c = createInstallRun({ query: "c", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(a, { status: "downloading" });
    patchInstallRun(b, { status: "done" });
    patchInstallRun(c, { status: "cancelled" });
    const active = listActiveInstallRuns();
    expect(active.map((r) => r.id)).toEqual([a]);
  });

  test("listInstallRuns returns newest first", async () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    await new Promise((r) => setTimeout(r, 5));
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const list = listInstallRuns(10);
    expect(list[0].id).toBe(b);
    expect(list[1].id).toBe(a);
  });
});
