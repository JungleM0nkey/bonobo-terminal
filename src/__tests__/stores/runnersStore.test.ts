import { describe, test, expect, beforeEach } from "bun:test";
import { useRunnersStore } from "../../stores/runnersStore.js";

beforeEach(() => {
  // Reset store state between tests
  useRunnersStore.setState({ byProject: {} });
});

describe("runnersStore", () => {
  test("upsertRunner stores by rid; removeRunner drops it", () => {
    useRunnersStore.getState().upsertRunner("p1", {
      rid: "r1", configId: "c1", port: 5170, status: "running", startedAt: 0, previewToken: "tok",
    });
    expect(useRunnersStore.getState().byProject["p1"]["r1"].status).toBe("running");
    useRunnersStore.getState().removeRunner("p1", "r1");
    expect(useRunnersStore.getState().byProject["p1"]?.["r1"]).toBeUndefined();
  });

  test("setStatus updates and preserves other fields", () => {
    useRunnersStore.getState().upsertRunner("p2", {
      rid: "r2", configId: "c2", port: 5171, status: "starting", startedAt: 0, previewToken: "tok",
    });
    useRunnersStore.getState().setStatus("p2", "r2", "running");
    expect(useRunnersStore.getState().byProject["p2"]["r2"]).toMatchObject({
      rid: "r2", port: 5171, status: "running",
    });
  });

  test("setAllForProject replaces project's runners", () => {
    useRunnersStore.getState().upsertRunner("p3", {
      rid: "old", configId: "c", port: 5170, status: "running", startedAt: 0, previewToken: "t",
    });
    useRunnersStore.getState().setAllForProject("p3", [
      { rid: "new1", configId: "c", port: 5172, status: "starting", startedAt: 0, previewToken: "t" },
      { rid: "new2", configId: "c", port: 5173, status: "starting", startedAt: 0, previewToken: "t" },
    ]);
    const proj = useRunnersStore.getState().byProject["p3"];
    expect(proj["old"]).toBeUndefined();
    expect(proj["new1"]).toBeDefined();
    expect(proj["new2"]).toBeDefined();
  });
});
