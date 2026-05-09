import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  __setInstallRunsDbForTest,
  createInstallRun,
  getInstallRun,
  patchInstallRun,
} from "../../../../services/modelPortal/installPipeline/store/installRunsDb.js";
import {
  resumeOrphans,
  __setPhaseRegistryForTest,
  __resetPhaseRegistryForTest,
} from "../../../../services/modelPortal/installPipeline/pipeline.js";

beforeEach(() => {
  __setInstallRunsDbForTest(new Database(":memory:"));
  __resetPhaseRegistryForTest();
});

describe("resumeOrphans", () => {
  test("rows in pending/resolving/selecting → failed", async () => {
    const a = createInstallRun({ query: "a", quality: "balanced", ctxTarget: 16384 });
    const b = createInstallRun({ query: "b", quality: "balanced", ctxTarget: 16384 });
    const c = createInstallRun({ query: "c", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(a, { status: "pending" });
    patchInstallRun(b, { status: "resolving" });
    patchInstallRun(c, { status: "selecting" });
    await resumeOrphans();
    expect(getInstallRun(a)!.status).toBe("failed");
    expect(getInstallRun(b)!.status).toBe("failed");
    expect(getInstallRun(c)!.status).toBe("failed");
    expect(getInstallRun(a)!.errorMessage).toBe("interrupted_before_download");
  });

  test("downloading/benching/tuning/activating → re-driven", async () => {
    const seen: string[] = [];
    __setPhaseRegistryForTest({
      resolving: async () => ({ kind: "advance" }),
      selecting: async () => ({ kind: "advance" }),
      downloading: async () => {
        seen.push("downloading");
        return { kind: "advance" };
      },
      benching: async () => {
        seen.push("benching");
        return { kind: "advance" };
      },
      tuning: async () => {
        seen.push("tuning");
        return { kind: "advance" };
      },
      activating: async () => {
        seen.push("activating");
        return { kind: "advance" };
      },
    });
    const id = createInstallRun({ query: "x", quality: "balanced", ctxTarget: 16384 });
    patchInstallRun(id, { status: "benching" });
    await resumeOrphans();
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual(["benching", "tuning", "activating"]);
    expect(getInstallRun(id)!.status).toBe("done");
  });
});
