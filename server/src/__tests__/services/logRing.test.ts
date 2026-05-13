/**
 * Tests for the in-memory log ring that powers `/api/system/logs[/stream]`.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  recordLog,
  snapshotLogs,
  clearLogs,
  getKnownTags,
  withRecordingDisabled,
  logRingEvents,
  getRingCapacity,
} from "../../services/logRing.js";

describe("logRing", () => {
  beforeEach(() => {
    clearLogs();
  });

  describe("recordLog + snapshotLogs", () => {
    it("records entries newest-first", () => {
      recordLog({ level: "info", tag: "a", msg: "first" });
      recordLog({ level: "info", tag: "a", msg: "second" });
      const snap = snapshotLogs();
      expect(snap.length).toBe(2);
      expect(snap[0].msg).toBe("second");
      expect(snap[1].msg).toBe("first");
    });

    it("assigns monotonic ids", () => {
      recordLog({ level: "info", tag: "a", msg: "one" });
      recordLog({ level: "info", tag: "a", msg: "two" });
      recordLog({ level: "info", tag: "a", msg: "three" });
      const ids = snapshotLogs().map((e) => e.id);
      // newest-first → ids strictly decreasing
      expect(ids[0]).toBeGreaterThan(ids[1]);
      expect(ids[1]).toBeGreaterThan(ids[2]);
    });
  });

  describe("filtering", () => {
    beforeEach(() => {
      recordLog({ level: "debug", tag: "orchestrator", msg: "starting round", convId: "c1" });
      recordLog({ level: "info", tag: "orchestrator", msg: "finish-rate event", convId: "c1" });
      recordLog({ level: "warn", tag: "llama", msg: "crash detected" });
      recordLog({ level: "error", tag: "llama", msg: "process exited" });
    });

    it("filters by level", () => {
      const warns = snapshotLogs({ level: ["warn", "error"] });
      expect(warns.length).toBe(2);
      expect(warns.every((e) => e.level === "warn" || e.level === "error")).toBe(true);
    });

    it("filters by tag", () => {
      const orch = snapshotLogs({ tag: ["orchestrator"] });
      expect(orch.length).toBe(2);
      expect(orch.every((e) => e.tag === "orchestrator")).toBe(true);
    });

    it("filters by convId", () => {
      const c1 = snapshotLogs({ convId: "c1" });
      expect(c1.length).toBe(2);
      expect(c1.every((e) => e.convId === "c1")).toBe(true);
    });

    it("filters by substring (case-insensitive)", () => {
      const hits = snapshotLogs({ q: "CRASH" });
      expect(hits.length).toBe(1);
      expect(hits[0].msg).toBe("crash detected");
    });

    it("filters by sinceId — only newer than threshold", () => {
      // After the 4 seeded entries, take the second-newest id and ask for >.
      const all = snapshotLogs();
      const threshold = all[2].id; // 3rd-newest, so 1 entry has id > threshold
      const filtered = snapshotLogs({ sinceId: threshold });
      expect(filtered.length).toBe(2);
      expect(filtered.every((e) => e.id > threshold)).toBe(true);
    });

    it("respects limit", () => {
      const five = snapshotLogs({ limit: 2 });
      expect(five.length).toBe(2);
    });

    it("composes multiple filters with AND semantics", () => {
      const out = snapshotLogs({ tag: ["orchestrator"], level: ["info"] });
      expect(out.length).toBe(1);
      expect(out[0].msg).toBe("finish-rate event");
    });
  });

  describe("eviction", () => {
    it("evicts the oldest entry once the ring fills", () => {
      const cap = getRingCapacity();
      // Seed cap+5 entries; the first 5 should be dropped.
      for (let i = 0; i < cap + 5; i++) {
        recordLog({ level: "info", tag: "test", msg: `entry-${i}` });
      }
      const snap = snapshotLogs({ limit: cap + 10 });
      expect(snap.length).toBe(cap);
      // Newest first, so snap[0] is the very last we wrote and snap[cap-1]
      // is the oldest still-present entry (entry-5).
      expect(snap[0].msg).toBe(`entry-${cap + 4}`);
      expect(snap[cap - 1].msg).toBe("entry-5");
    });
  });

  describe("clearLogs", () => {
    it("drops everything and reports the count", () => {
      recordLog({ level: "info", tag: "a", msg: "x" });
      recordLog({ level: "info", tag: "a", msg: "y" });
      const { cleared } = clearLogs();
      expect(cleared).toBe(2);
      expect(snapshotLogs()).toEqual([]);
      expect(getKnownTags()).toEqual([]);
    });
  });

  describe("getKnownTags", () => {
    it("returns a sorted distinct tag list", () => {
      recordLog({ level: "info", tag: "zeta", msg: "x" });
      recordLog({ level: "info", tag: "alpha", msg: "y" });
      recordLog({ level: "info", tag: "alpha", msg: "z" }); // duplicate
      expect(getKnownTags()).toEqual(["alpha", "zeta"]);
    });
  });

  describe("withRecordingDisabled", () => {
    it("suppresses recordLog calls during the wrapped function", () => {
      withRecordingDisabled(() => {
        recordLog({ level: "info", tag: "suppressed", msg: "should not land" });
      });
      expect(snapshotLogs()).toEqual([]);
    });

    it("restores after the wrapped function exits, even on throw", () => {
      try {
        withRecordingDisabled(() => {
          throw new Error("oops");
        });
      } catch { /* expected */ }
      recordLog({ level: "info", tag: "after", msg: "lands" });
      expect(snapshotLogs().length).toBe(1);
    });
  });

  describe("event emission", () => {
    it("fires `entry` events to subscribers", () => {
      const received: string[] = [];
      const listener = (e: { msg: string }) => received.push(e.msg);
      logRingEvents.on("entry", listener);
      try {
        recordLog({ level: "info", tag: "x", msg: "hello" });
        recordLog({ level: "info", tag: "x", msg: "world" });
      } finally {
        logRingEvents.off("entry", listener);
      }
      expect(received).toEqual(["hello", "world"]);
    });

    it("does not fire when recording is disabled", () => {
      const received: string[] = [];
      const listener = (e: { msg: string }) => received.push(e.msg);
      logRingEvents.on("entry", listener);
      try {
        withRecordingDisabled(() => {
          recordLog({ level: "info", tag: "x", msg: "ignored" });
        });
      } finally {
        logRingEvents.off("entry", listener);
      }
      expect(received).toEqual([]);
    });
  });
});
