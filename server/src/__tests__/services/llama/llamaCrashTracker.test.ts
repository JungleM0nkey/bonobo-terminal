/**
 * Unit tests for CrashTracker — ring buffer, immutability, clear, recentCount.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { CrashTracker, type CrashRecord } from "../../../services/llama/process/llamaCrashTracker.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCrash(overrides: Partial<CrashRecord> = {}): CrashRecord {
  return {
    timestamp: Date.now(),
    exitCode: 1,
    signal: "SIGABRT",
    uptimeMs: 5_000,
    autoRestarted: false,
    presetId: "qwen3-30b-q4",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("CrashTracker", () => {
  let tracker: CrashTracker;

  beforeEach(() => {
    tracker = new CrashTracker();
  });

  // ---- Basic recording -----------------------------------------------------

  it("starts with empty history", () => {
    expect(tracker.history).toEqual([]);
  });

  it("records a single crash entry", () => {
    const entry = makeCrash();
    tracker.record(entry);

    expect(tracker.history).toHaveLength(1);
    expect(tracker.history[0]).toEqual(entry);
  });

  it("records multiple entries in order (newest last)", () => {
    const a = makeCrash({ exitCode: 1 });
    const b = makeCrash({ exitCode: 2 });
    const c = makeCrash({ exitCode: 3 });

    tracker.record(a);
    tracker.record(b);
    tracker.record(c);

    expect(tracker.history).toEqual([a, b, c]);
  });

  // ---- Ring buffer ---------------------------------------------------------

  it("caps at 10 entries, dropping oldest first", () => {
    for (let i = 0; i < 12; i++) {
      tracker.record(makeCrash({ exitCode: i }));
    }

    const history = tracker.history;
    expect(history).toHaveLength(10);
    // Oldest two (exitCode 0, 1) should be gone
    expect(history[0].exitCode).toBe(2);
    expect(history[9].exitCode).toBe(11);
  });

  it("retains exactly 10 after recording exactly 10", () => {
    for (let i = 0; i < 10; i++) {
      tracker.record(makeCrash({ exitCode: i }));
    }

    expect(tracker.history).toHaveLength(10);
    expect(tracker.history[0].exitCode).toBe(0);
    expect(tracker.history[9].exitCode).toBe(9);
  });

  // ---- Clear ---------------------------------------------------------------

  it("clear() empties the history", () => {
    tracker.record(makeCrash());
    tracker.record(makeCrash());
    tracker.clear();

    expect(tracker.history).toEqual([]);
  });

  it("can record new entries after clear()", () => {
    tracker.record(makeCrash({ exitCode: 1 }));
    tracker.clear();
    tracker.record(makeCrash({ exitCode: 99 }));

    expect(tracker.history).toHaveLength(1);
    expect(tracker.history[0].exitCode).toBe(99);
  });

  // ---- Immutability --------------------------------------------------------

  it("history returns a defensive copy (mutations don't affect internal state)", () => {
    tracker.record(makeCrash());
    const copy = tracker.history;

    // Mutate the returned array
    copy.push(makeCrash({ exitCode: 999 }));
    copy.length = 0;

    // Internal state should be unchanged
    expect(tracker.history).toHaveLength(1);
  });

  it("history returns a new array reference each time", () => {
    tracker.record(makeCrash());
    const a = tracker.history;
    const b = tracker.history;

    expect(a).toEqual(b);
    expect(a).not.toBe(b); // different reference
  });

  // ---- recentCount ---------------------------------------------------------

  it("recentCount returns 0 when no crashes", () => {
    expect(tracker.recentCount(60_000)).toBe(0);
  });

  it("recentCount counts crashes within the window", () => {
    const now = Date.now();
    tracker.record(makeCrash({ timestamp: now - 10_000, exitCode: 139, signal: "SIGSEGV", uptimeMs: 15000, autoRestarted: true, presetId: null }));
    tracker.record(makeCrash({ timestamp: now - 5_000, exitCode: 139, signal: "SIGSEGV", uptimeMs: 15000, autoRestarted: true, presetId: null }));
    tracker.record(makeCrash({ timestamp: now - 1_000, exitCode: 139, signal: "SIGSEGV", uptimeMs: 15000, autoRestarted: false, presetId: null }));
    expect(tracker.recentCount(60_000)).toBe(3);
  });

  it("recentCount excludes crashes outside the window", () => {
    const now = Date.now();
    tracker.record(makeCrash({ timestamp: now - 120_000, exitCode: 139, signal: "SIGSEGV", uptimeMs: 15000, autoRestarted: true, presetId: null }));
    tracker.record(makeCrash({ timestamp: now - 5_000, exitCode: 139, signal: "SIGSEGV", uptimeMs: 15000, autoRestarted: true, presetId: null }));
    expect(tracker.recentCount(60_000)).toBe(1);
  });

  it("recentCount returns 0 after clear()", () => {
    tracker.record(makeCrash());
    tracker.clear();
    expect(tracker.recentCount(60_000)).toBe(0);
  });
});
