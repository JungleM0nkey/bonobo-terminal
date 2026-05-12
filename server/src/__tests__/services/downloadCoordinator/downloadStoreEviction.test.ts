/**
 * Phase C4 — DownloadStore terminal-entry LRU eviction.
 *
 * The store caps terminal-state (`complete` / `error`) entries at
 * MAX_TERMINAL_ENTRIES (100) with FIFO eviction so `downloads.json` does not
 * grow unbounded over months of uptime. Active downloads never count against
 * the cap.
 */

import { describe, it, expect } from "bun:test";
import {
  DownloadStore,
  MAX_TERMINAL_ENTRIES,
} from "../../../services/downloadCoordinator/downloadStore.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";

function makeEntry(id: string, status: DownloadEntry["status"] = "complete"): DownloadEntry {
  return {
    id,
    groupId: null,
    source: "easydl",
    url: `https://example.com/${id}.gguf`,
    filename: `${id}.gguf`,
    destPath: `/tmp/${id}.gguf`,
    status,
    downloaded: 1024,
    total: 1024,
    speed: 0,
    percent: 100,
    startedAt: Date.now(),
  };
}

function makeStore() {
  const removed: string[] = [];
  let lastPersisted: DownloadEntry[] = [];
  const store = new DownloadStore({
    notify: {
      emitUpdate: () => {},
      emitRemoved: (id: string) => { removed.push(id); },
    },
    persist: (entries) => { lastPersisted = entries; },
    progressThrottleMs: 100,
  });
  return { store, removed, getPersisted: () => lastPersisted };
}

describe("DownloadStore — terminal-entry LRU eviction (Phase C4)", () => {
  it("MAX_TERMINAL_ENTRIES is exposed as a module-level constant", () => {
    expect(MAX_TERMINAL_ENTRIES).toBe(100);
  });

  it("caps terminal entries at MAX_TERMINAL_ENTRIES on transition", () => {
    const { store } = makeStore();
    // Insert 150 entries as `downloading` then transition each to `complete`.
    for (let i = 0; i < 150; i++) {
      const id = `dl-${i.toString().padStart(3, "0")}`;
      store.insert(makeEntry(id, "downloading"));
      store.transition(id, { status: "complete" });
    }
    expect(store.size).toBe(MAX_TERMINAL_ENTRIES);
  });

  it("evicts the oldest terminal entries (FIFO)", () => {
    const { store, removed } = makeStore();
    for (let i = 0; i < 150; i++) {
      const id = `dl-${i.toString().padStart(3, "0")}`;
      store.insert(makeEntry(id, "downloading"));
      store.transition(id, { status: "complete" });
    }
    // The oldest 50 should be evicted; ids 050..149 should remain.
    expect(store.get("dl-000")).toBeNull();
    expect(store.get("dl-049")).toBeNull();
    expect(store.get("dl-050")).not.toBeNull();
    expect(store.get("dl-149")).not.toBeNull();
    expect(removed).toContain("dl-000");
    expect(removed).toContain("dl-049");
    expect(removed).not.toContain("dl-050");
  });

  it("does not evict active (downloading) entries", () => {
    const { store } = makeStore();
    // 20 active downloads stay open.
    for (let i = 0; i < 20; i++) {
      store.insert(makeEntry(`active-${i}`, "downloading"));
    }
    // 120 completed entries → 20 of those should be evicted, 100 remain;
    // the 20 active ones are untouched.
    for (let i = 0; i < 120; i++) {
      const id = `done-${i.toString().padStart(3, "0")}`;
      store.insert(makeEntry(id, "downloading"));
      store.transition(id, { status: "complete" });
    }
    expect(store.size).toBe(MAX_TERMINAL_ENTRIES + 20);
    for (let i = 0; i < 20; i++) {
      expect(store.get(`active-${i}`)).not.toBeNull();
    }
  });

  it("re-touches a terminal entry on subsequent transition (bumps to MRU)", () => {
    const { store } = makeStore();
    store.insert(makeEntry("first", "downloading"));
    store.transition("first", { status: "complete" });
    // Fill up to the cap with newer entries.
    for (let i = 0; i < MAX_TERMINAL_ENTRIES - 1; i++) {
      const id = `other-${i}`;
      store.insert(makeEntry(id, "downloading"));
      store.transition(id, { status: "complete" });
    }
    // Re-touch "first" so it becomes MRU.
    store.transition("first", { status: "error", error: "retry failed" });
    // One more completion should evict the now-oldest "other-0", not "first".
    store.insert(makeEntry("newest", "downloading"));
    store.transition("newest", { status: "complete" });
    expect(store.get("first")).not.toBeNull();
    expect(store.get("other-0")).toBeNull();
  });

  it("treats fresh inserts in terminal state (registerCompleted path) as LRU candidates", () => {
    const { store } = makeStore();
    for (let i = 0; i < 150; i++) {
      // Direct insert of a `complete` entry (mirrors registerCompleted()).
      store.insert(makeEntry(`reg-${i.toString().padStart(3, "0")}`, "complete"));
    }
    expect(store.size).toBe(MAX_TERMINAL_ENTRIES);
    expect(store.get("reg-000")).toBeNull();
    expect(store.get("reg-149")).not.toBeNull();
  });

  it("applyTerminalCapAfterBoot trims boot-time loaded terminal entries", () => {
    const { store } = makeStore();
    for (let i = 0; i < 150; i++) {
      store.insertFromDisk(makeEntry(`boot-${i.toString().padStart(3, "0")}`, "complete"));
    }
    // Boot-time inserts don't trigger eviction; the cap is applied via the
    // public hook the lifecycle boot path calls.
    expect(store.size).toBe(150);
    const evicted = store.applyTerminalCapAfterBoot();
    expect(evicted).toBe(50);
    expect(store.size).toBe(MAX_TERMINAL_ENTRIES);
  });

  it("evict() drops the id from the terminal tracking set", () => {
    const { store } = makeStore();
    store.insert(makeEntry("alpha", "downloading"));
    store.transition("alpha", { status: "complete" });
    store.evict("alpha");
    // Re-insert; the cap shouldn't double-count the dead id.
    for (let i = 0; i < MAX_TERMINAL_ENTRIES; i++) {
      const id = `beta-${i}`;
      store.insert(makeEntry(id, "downloading"));
      store.transition(id, { status: "complete" });
    }
    expect(store.size).toBe(MAX_TERMINAL_ENTRIES);
  });
});
