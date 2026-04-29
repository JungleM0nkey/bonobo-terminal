import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  startPipeline,
  cancelPipeline,
  __setPhaseRegistryForTest,
  __resetPhaseRegistryForTest,
} from "../../../../services/modelPortal/installPipeline/pipeline.js";
import type {
  Phase,
  PhaseResult,
  PipelineCtx,
} from "../../../../services/modelPortal/installPipeline/types.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  __resetPhaseRegistryForTest();
});

describe("pipeline driver", () => {
  test("happy path: runs all phases in order", async () => {
    const order: Phase[] = [];
    const stub = (phase: Phase) =>
      async (_ctx: PipelineCtx): Promise<PhaseResult> => {
        order.push(phase);
        return { kind: "advance" };
      };
    __setPhaseRegistryForTest({
      resolving: stub("resolving"),
      selecting: stub("selecting"),
      downloading: stub("downloading"),
      benching: stub("benching"),
      tuning: stub("tuning"),
      activating: stub("activating"),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    expect(order).toEqual([
      "resolving",
      "selecting",
      "downloading",
      "benching",
      "tuning",
      "activating",
    ]);
    expect(getInstallRun(id)!.status).toBe("done");
  });

  test("halt result stops the pipeline without failing", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => ({
        kind: "halt",
        reason: "awaiting_clarification",
        patch: {
          candidates: [
            { repoId: "a/b", trustTier: "official", variant: "Instruct", paramsB: 8, fitsAtAll: true },
            { repoId: "c/d", trustTier: "trusted-requanter", variant: "Instruct", paramsB: 8, fitsAtAll: true },
          ],
        },
      }),
      selecting: async () => { throw new Error("should not run"); },
      downloading: async () => { throw new Error("should not run"); },
      benching: async () => { throw new Error("should not run"); },
      tuning: async () => { throw new Error("should not run"); },
      activating: async () => { throw new Error("should not run"); },
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("awaiting_clarification");
    expect(row.candidates).toHaveLength(2);
  });

  test("fail result records phase + error", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => ({ kind: "advance" }),
      selecting: async () => ({ kind: "fail", error: new Error("no GPU") }),
      downloading: async () => { throw new Error("should not run"); },
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("failed");
    expect(row.failedPhase).toBe("selecting");
    expect(row.errorMessage).toContain("no GPU");
  });

  test("uncaught throw becomes failed", async () => {
    __setPhaseRegistryForTest({
      resolving: async () => { throw new Error("kaboom"); },
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => ({ kind: "advance" }),
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    await startPipeline(id);
    const row = getInstallRun(id)!;
    expect(row.status).toBe("failed");
    expect(row.failedPhase).toBe("resolving");
    expect(row.errorMessage).toContain("kaboom");
  });

  test("cancel between phases marks cancelled", async () => {
    let started = false;
    __setPhaseRegistryForTest({
      resolving: async (_, signal) => {
        started = true;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 100);
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("aborted", "AbortError"));
          });
        });
        return { kind: "advance" };
      },
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => ({ kind: "advance" }),
      benching: async () => ({ kind: "advance" }),
      tuning: async () => ({ kind: "advance" }),
      activating: async () => ({ kind: "advance" }),
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    const promise = startPipeline(id);
    await new Promise((r) => setTimeout(r, 10));
    expect(started).toBe(true);
    cancelPipeline(id);
    await promise;
    expect(getInstallRun(id)!.status).toBe("cancelled");
  });
});
