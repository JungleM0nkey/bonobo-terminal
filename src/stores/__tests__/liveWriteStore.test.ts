import { describe, it, expect, beforeEach } from "bun:test";
import { useLiveWriteStore, __resetLiveWriteStoreForTests } from "../liveWriteStore";

describe("liveWriteStore", () => {
  beforeEach(() => {
    __resetLiveWriteStoreForTests();
  });

  it("creates an entry on first upsertDelta and preserves startedAt", async () => {
    const before = Date.now();
    useLiveWriteStore.getState().upsertDelta("tc-1", "script-a", "hello");
    const entry = useLiveWriteStore.getState().entries.get("tc-1");
    expect(entry).toBeDefined();
    expect(entry?.scriptId).toBe("script-a");
    expect(entry?.partial).toBe("hello");
    expect(entry?.status).toBe("writing");
    expect(entry?.startedAt).toBeGreaterThanOrEqual(before);

    const startedAt = entry!.startedAt;
    // Subsequent delta keeps startedAt stable.
    useLiveWriteStore.getState().upsertDelta("tc-1", "script-a", "hello world");
    const next = useLiveWriteStore.getState().entries.get("tc-1");
    expect(next?.partial).toBe("hello world");
    expect(next?.startedAt).toBe(startedAt);
  });

  it("yields a fresh Map instance on each mutation so subscribers fire", () => {
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "a");
    const m1 = useLiveWriteStore.getState().entries;
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "ab");
    const m2 = useLiveWriteStore.getState().entries;
    expect(m1).not.toBe(m2);
  });

  it("finalize flips status but keeps the entry around (for the editor's terminal-state read)", () => {
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "abc");
    useLiveWriteStore.getState().finalize("tc-1", "done");
    const entry = useLiveWriteStore.getState().entries.get("tc-1");
    expect(entry?.status).toBe("done");
    expect(entry?.partial).toBe("abc");
  });

  it("finalize is a no-op when no entry exists", () => {
    useLiveWriteStore.getState().finalize("tc-missing", "done");
    expect(useLiveWriteStore.getState().entries.size).toBe(0);
  });

  it("clear removes an entry immediately", () => {
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "x");
    useLiveWriteStore.getState().clear("tc-1");
    expect(useLiveWriteStore.getState().entries.has("tc-1")).toBe(false);
  });

  it("clear on an unknown id is a no-op", () => {
    expect(() => useLiveWriteStore.getState().clear("nope")).not.toThrow();
  });

  it("a subsequent upsertDelta cancels a pending finalize-cleanup timer", async () => {
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "a");
    useLiveWriteStore.getState().finalize("tc-1", "done");
    // The store schedules a 5s cleanup; another delta should cancel it.
    useLiveWriteStore.getState().upsertDelta("tc-1", "s", "ab");
    const entry = useLiveWriteStore.getState().entries.get("tc-1");
    expect(entry?.status).toBe("writing");
    expect(entry?.partial).toBe("ab");
  });
});
