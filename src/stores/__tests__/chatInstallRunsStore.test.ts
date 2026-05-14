/**
 * chatInstallRunsStore.test.ts — Phase C3 (2026-05-13).
 */

import { describe, expect, test, beforeEach } from "bun:test";
import { useChatInstallRunsStore } from "../chatInstallRunsStore.js";

function reset() {
  useChatInstallRunsStore.setState({ runs: new Map() });
}

beforeEach(reset);

describe("useChatInstallRunsStore", () => {
  test("apply records a new run with current timestamps", () => {
    const store = useChatInstallRunsStore.getState();
    store.apply({
      runId: "r1",
      phase: "resolving",
      bytesDone: null,
      bytesTotal: null,
    });
    const run = useChatInstallRunsStore.getState().runs.get("r1");
    expect(run).toBeDefined();
    expect(run!.phase).toBe("resolving");
    expect(run!.startedAt).toBeGreaterThan(0);
    expect(run!.updatedAt).toBeGreaterThanOrEqual(run!.startedAt);
  });

  test("apply preserves startedAt across updates, bumps updatedAt", async () => {
    const store = useChatInstallRunsStore.getState();
    store.apply({ runId: "r1", phase: "resolving", bytesDone: null, bytesTotal: null });
    const first = useChatInstallRunsStore.getState().runs.get("r1")!;
    await new Promise((r) => setTimeout(r, 5));
    store.apply({ runId: "r1", phase: "downloading", bytesDone: 10, bytesTotal: 100 });
    const second = useChatInstallRunsStore.getState().runs.get("r1")!;
    expect(second.startedAt).toBe(first.startedAt);
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    expect(second.phase).toBe("downloading");
    expect(second.bytesDone).toBe(10);
  });

  test("clear removes the run", () => {
    const store = useChatInstallRunsStore.getState();
    store.apply({ runId: "r1", phase: "resolving", bytesDone: null, bytesTotal: null });
    store.clear("r1");
    expect(useChatInstallRunsStore.getState().runs.has("r1")).toBe(false);
  });

  test("awaiting_clarification persists (no auto-GC)", async () => {
    const store = useChatInstallRunsStore.getState();
    store.apply({
      runId: "r1",
      phase: "awaiting_clarification",
      bytesDone: null,
      bytesTotal: null,
      candidates: [
        { repoId: "Qwen/X", trustTier: "official", variant: "Q4_K_M", paramsB: 8, fitsAtAll: true },
      ],
    });
    // Wait briefly — would-be GC for terminal phases happens after a
    // grace window; we're verifying the awaiting_clarification carve-out
    // doesn't schedule one. Short wait keeps the test fast.
    await new Promise((r) => setTimeout(r, 30));
    expect(useChatInstallRunsStore.getState().runs.has("r1")).toBe(true);
    expect(useChatInstallRunsStore.getState().runs.get("r1")!.candidates).toHaveLength(1);
  });
});
