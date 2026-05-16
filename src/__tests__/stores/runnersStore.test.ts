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

  test("setAllForProject preserves locally-known runner in starting state (reload race)", () => {
    // Simulate the race: a startRunner upsert lands while reload's GET is in flight.
    useRunnersStore.getState().upsertRunner("p4", {
      rid: "inflight", configId: "c", port: 5180, status: "starting", startedAt: Date.now(), previewToken: "t",
    });
    // Server snapshot doesn't yet include the inflight runner.
    useRunnersStore.getState().setAllForProject("p4", [
      { rid: "other", configId: "c", port: 5181, status: "running", startedAt: 0, previewToken: "t" },
    ]);
    const proj = useRunnersStore.getState().byProject["p4"];
    expect(proj["inflight"]).toBeDefined();
    expect(proj["inflight"].status).toBe("starting");
    expect(proj["other"]).toBeDefined();
  });

  test("setAllForProject still evicts runners that have moved to terminal state locally but disappeared server-side", () => {
    useRunnersStore.getState().upsertRunner("p5", {
      rid: "gone", configId: "c", port: 5190, status: "exited", startedAt: 0, previewToken: "t",
    });
    useRunnersStore.getState().setAllForProject("p5", []);
    expect(useRunnersStore.getState().byProject["p5"]["gone"]).toBeUndefined();
  });
});
