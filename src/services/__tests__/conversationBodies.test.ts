import { describe, it, expect, beforeEach } from "bun:test";
import {
  loadBody,
  getBody,
  seedBody,
  mutateBody,
  dropBody,
  enforceLru,
  setPinChecker,
  subscribeBody,
  __resetBodiesForTests,
  __getCacheSnapshot,
} from "../conversationBodies.js";
import type { ChatMessage } from "../../types/chat.js";

function msg(id: string, content: string): ChatMessage {
  return { id, role: "user", content, timestamp: Date.now() };
}

beforeEach(() => {
  __resetBodiesForTests();
});

describe("conversationBodies", () => {
  it("seedBody + getBody round-trip", () => {
    seedBody("a", [msg("m1", "hello")]);
    const body = getBody("a");
    expect(body).toBeDefined();
    expect(body?.length).toBe(1);
  });

  it("mutateBody applies the function in place", () => {
    seedBody("a", [msg("m1", "hello")]);
    mutateBody("a", (msgs) => [...msgs, msg("m2", "world")]);
    expect(getBody("a")?.length).toBe(2);
  });

  it("mutateBody is a no-op for uncached convs", () => {
    const applied = mutateBody("missing", (msgs) => [...msgs, msg("m1", "x")]);
    expect(applied).toBe(false);
    expect(getBody("missing")).toBeUndefined();
  });

  it("dropBody removes the entry from the cache and LRU", () => {
    seedBody("a", [msg("m1", "a")]);
    seedBody("b", [msg("m1", "b")]);
    dropBody("a");
    const snap = __getCacheSnapshot();
    expect(snap.bodies).not.toContain("a");
    expect(snap.lru).not.toContain("a");
  });

  it("subscribeBody fires on mutation", () => {
    seedBody("a", [msg("m1", "initial")]);
    let calls = 0;
    let lastLength = 0;
    const unsub = subscribeBody("a", (msgs) => {
      calls++;
      lastLength = msgs.length;
    });
    mutateBody("a", (msgs) => [...msgs, msg("m2", "added")]);
    expect(calls).toBe(1);
    expect(lastLength).toBe(2);
    unsub();
    mutateBody("a", (msgs) => msgs.slice(0, 1));
    expect(calls).toBe(1); // unsubscribed
  });

  it("enforceLru evicts the oldest unpinned body when capacity exceeded", () => {
    // LRU cap is 3; insert 4 unpinned bodies — oldest must evict.
    setPinChecker(() => false);
    seedBody("a", []);
    seedBody("b", []);
    seedBody("c", []);
    seedBody("d", []);
    enforceLru();
    const snap = __getCacheSnapshot();
    expect(snap.bodies.length).toBe(3);
    expect(snap.bodies).not.toContain("a"); // oldest evicted
    expect(snap.bodies).toEqual(expect.arrayContaining(["b", "c", "d"]));
  });

  it("enforceLru keeps pinned bodies even when over capacity", () => {
    setPinChecker((id) => id === "pinned");
    seedBody("pinned", []);
    seedBody("a", []);
    seedBody("b", []);
    seedBody("c", []);
    seedBody("d", []);
    enforceLru();
    const snap = __getCacheSnapshot();
    // 4 total: 1 pinned + 3 unpinned (cap)
    expect(snap.bodies.length).toBe(4);
    expect(snap.bodies).toContain("pinned");
  });

  // Note: loadBody's inflight dedup for cold cache misses requires a real
  // IndexedDB; bun's test runtime doesn't ship one. Audit the implementation
  // in conversationBodies.ts:loadBody — the inflight Map check happens
  // before the Dexie call.

  it("loadBody returns cached body on hit", async () => {
    const initial = [msg("m1", "cached")];
    seedBody("a", initial);
    const got = await loadBody("a");
    expect(got).toBe(initial);
  });
});
