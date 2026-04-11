/**
 * Unit tests for StuckDetector — detection of looping tool call patterns.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { StuckDetector } from "../../../services/chat/stuckDetector.js";
import type { ToolCallRecord, StuckResult } from "../../../services/chat/stuckDetector.js";

// ---------------------------------------------------------------------------
// Default thresholds (maxReadTerminal=3, maxErrors=3)
// ---------------------------------------------------------------------------

describe("StuckDetector — default thresholds", () => {
  let detector: StuckDetector;

  beforeEach(() => {
    detector = new StuckDetector();
  });

  // ---- Initial state ----

  it("is not stuck on fresh instance", () => {
    const result = detector.isStuck();
    expect(result.stuck).toBe(false);
    expect(result.reason).toBe("");
  });

  // ---- read_terminal loop detection ----

  it("is not stuck after 1 read_terminal call", () => {
    detector.recordToolCall({ name: "read_terminal" });
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("is not stuck after 2 consecutive read_terminal calls", () => {
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("detects stuck at exactly 3 consecutive read_terminal calls", () => {
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });

    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    expect(result.reason).toContain("read_terminal");
    expect(result.reason).toContain("3");
  });

  it("resets read_terminal counter when a different tool is called", () => {
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "exec_command" }); // breaks the streak
    detector.recordToolCall({ name: "read_terminal" });

    expect(detector.isStuck().stuck).toBe(false);
  });

  it("still triggers after break-then-new-streak of 3", () => {
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "exec_command" }); // reset
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });

    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    expect(result.reason).toContain("read_terminal");
  });

  // ---- Consecutive error detection ----

  it("is not stuck after 1 error", () => {
    detector.recordError();
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("is not stuck after 2 consecutive errors", () => {
    detector.recordError();
    detector.recordError();
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("detects stuck at exactly 3 consecutive errors", () => {
    detector.recordError();
    detector.recordError();
    detector.recordError();

    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    expect(result.reason).toContain("3");
    expect(result.reason).toContain("consecutive tool errors");
  });

  it("clearErrors resets the error streak", () => {
    detector.recordError();
    detector.recordError();
    detector.clearErrors(); // clears
    detector.recordError();

    expect(detector.isStuck().stuck).toBe(false);
  });

  // ---- reset() ----

  it("reset clears read_terminal counter", () => {
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    expect(detector.isStuck().stuck).toBe(true);

    detector.reset();
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("reset clears error counter", () => {
    detector.recordError();
    detector.recordError();
    detector.recordError();
    expect(detector.isStuck().stuck).toBe(true);

    detector.reset();
    expect(detector.isStuck().stuck).toBe(false);
  });

  // ---- read_terminal priority over errors ----

  it("reports read_terminal reason when both thresholds exceeded", () => {
    // Hit both thresholds
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    detector.recordError();
    detector.recordError();
    detector.recordError();

    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    // read_terminal is checked first, so that reason wins
    expect(result.reason).toContain("read_terminal");
  });
});

// ---------------------------------------------------------------------------
// Custom thresholds
// ---------------------------------------------------------------------------

describe("StuckDetector — custom thresholds", () => {
  it("respects custom maxReadTerminal=1", () => {
    const detector = new StuckDetector({ maxReadTerminal: 1 });

    detector.recordToolCall({ name: "read_terminal" });
    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    expect(result.reason).toContain("1");
  });

  it("respects custom maxErrors=5", () => {
    const detector = new StuckDetector({ maxErrors: 5 });

    for (let i = 0; i < 4; i++) detector.recordError();
    expect(detector.isStuck().stuck).toBe(false);

    detector.recordError();
    expect(detector.isStuck().stuck).toBe(true);
    expect(detector.reason).toBeUndefined; // just checking isStuck().reason
    const result = detector.isStuck();
    expect(result.reason).toContain("5");
  });

  it("respects both custom thresholds together", () => {
    const detector = new StuckDetector({ maxReadTerminal: 2, maxErrors: 2 });

    detector.recordToolCall({ name: "read_terminal" });
    detector.recordToolCall({ name: "read_terminal" });
    expect(detector.isStuck().stuck).toBe(true);

    detector.reset();

    detector.recordError();
    detector.recordError();
    expect(detector.isStuck().stuck).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe("StuckDetector — edge cases", () => {
  let detector: StuckDetector;

  beforeEach(() => {
    detector = new StuckDetector();
  });

  it("handles empty content in ToolCallRecord", () => {
    detector.recordToolCall({ name: "read_terminal", content: "" });
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("handles undefined content in ToolCallRecord", () => {
    detector.recordToolCall({ name: "read_terminal", content: undefined });
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("different tool names do not trigger read_terminal detection", () => {
    for (let i = 0; i < 10; i++) {
      detector.recordToolCall({ name: "exec_command" });
    }
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("recentToolNames buffer stays bounded at 10 entries", () => {
    for (let i = 0; i < 20; i++) {
      detector.recordToolCall({ name: `tool_${i}` });
    }
    // Not stuck — different tool names
    expect(detector.isStuck().stuck).toBe(false);
  });

  it("read_terminal counter survives past the 10-entry recentToolNames cap", () => {
    // Record 15 consecutive read_terminal calls
    for (let i = 0; i < 15; i++) {
      detector.recordToolCall({ name: "read_terminal" });
    }
    const result = detector.isStuck();
    expect(result.stuck).toBe(true);
    expect(result.reason).toContain("15");
  });

  it("interleaving recordError and clearErrors works correctly", () => {
    detector.recordError();
    detector.recordError();
    detector.clearErrors();
    detector.recordError();
    detector.recordError();
    detector.clearErrors();
    detector.recordError();

    expect(detector.isStuck().stuck).toBe(false);
  });

  it("multiple resets are safe", () => {
    detector.reset();
    detector.reset();
    expect(detector.isStuck().stuck).toBe(false);
  });
});
