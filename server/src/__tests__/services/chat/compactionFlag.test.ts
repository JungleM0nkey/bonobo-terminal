/**
 * Unit tests for compaction mode flag — counter semantics, floor at zero.
 *
 * Because the flag is module-level state, each test must reset it to a known
 * state. We decrement enough times to guarantee the counter is at zero before
 * each test.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { setCompactionMode, isCompactionMode } from "../../../services/chat/shared/compactionFlag.js";

// ---------------------------------------------------------------------------
// Reset helper
// ---------------------------------------------------------------------------

/** Drive the counter back to 0 by decrementing a safe number of times. */
function resetCounter() {
  for (let i = 0; i < 100; i++) {
    setCompactionMode(false);
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("compactionFlag", () => {
  beforeEach(() => {
    resetCounter();
  });

  it("default state is false (not in compaction mode)", () => {
    expect(isCompactionMode()).toBe(false);
  });

  it("setCompactionMode(true) enables compaction mode", () => {
    setCompactionMode(true);
    expect(isCompactionMode()).toBe(true);
  });

  it("setCompactionMode(false) after true disables compaction mode", () => {
    setCompactionMode(true);
    setCompactionMode(false);
    expect(isCompactionMode()).toBe(false);
  });

  // ---- Counter semantics ---------------------------------------------------

  it("multiple true calls increment counter — single false does not disable", () => {
    setCompactionMode(true);
    setCompactionMode(true);
    setCompactionMode(true);

    // One false decrements by 1, but counter is still 2
    setCompactionMode(false);
    expect(isCompactionMode()).toBe(true);
  });

  it("matching number of true/false calls returns to inactive", () => {
    setCompactionMode(true);
    setCompactionMode(true);
    setCompactionMode(true);

    setCompactionMode(false);
    setCompactionMode(false);
    setCompactionMode(false);

    expect(isCompactionMode()).toBe(false);
  });

  // ---- Floor at zero -------------------------------------------------------

  it("counter does not go below zero (extra false calls are safe)", () => {
    // Counter is already 0 from beforeEach reset
    setCompactionMode(false);
    setCompactionMode(false);

    expect(isCompactionMode()).toBe(false);

    // After over-decrementing, a single true should enable
    setCompactionMode(true);
    expect(isCompactionMode()).toBe(true);
  });

  it("alternating true/false tracks correctly", () => {
    setCompactionMode(true);
    expect(isCompactionMode()).toBe(true);

    setCompactionMode(false);
    expect(isCompactionMode()).toBe(false);

    setCompactionMode(true);
    expect(isCompactionMode()).toBe(true);

    setCompactionMode(true);
    expect(isCompactionMode()).toBe(true);

    setCompactionMode(false);
    expect(isCompactionMode()).toBe(true); // counter = 1

    setCompactionMode(false);
    expect(isCompactionMode()).toBe(false); // counter = 0
  });
});
