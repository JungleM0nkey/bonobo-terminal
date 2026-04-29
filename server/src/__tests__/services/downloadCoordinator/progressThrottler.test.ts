import { describe, it, expect } from "bun:test";
import { ProgressThrottler } from "../../../services/downloadCoordinator/progressThrottler.js";

describe("ProgressThrottler", () => {
  it("returns true on first call", () => {
    const throttler = new ProgressThrottler(1000);
    expect(throttler.shouldReport(0)).toBe(true);
  });

  it("returns false within the interval window", () => {
    const throttler = new ProgressThrottler(1000);
    throttler.shouldReport(0);
    expect(throttler.shouldReport(500)).toBe(false);
    expect(throttler.shouldReport(999)).toBe(false);
  });

  it("returns true exactly at the interval boundary", () => {
    const throttler = new ProgressThrottler(1000);
    throttler.shouldReport(0);
    expect(throttler.shouldReport(1000)).toBe(true);
  });

  it("returns true after the interval window", () => {
    const throttler = new ProgressThrottler(1000);
    throttler.shouldReport(0);
    expect(throttler.shouldReport(1001)).toBe(true);
  });

  it("updates lastReportAt on each successful report", () => {
    const throttler = new ProgressThrottler(500);
    throttler.shouldReport(0); // Reports at 0, lastReportAt = 0
    expect(throttler.shouldReport(200)).toBe(false); // Within window
    expect(throttler.shouldReport(500)).toBe(true); // At boundary, lastReportAt = 500
    expect(throttler.shouldReport(800)).toBe(false); // Within new window
    expect(throttler.shouldReport(1000)).toBe(true); // At new boundary, lastReportAt = 1000
  });

  it("uses Date.now() as default when now parameter is omitted", () => {
    const throttler = new ProgressThrottler(100);
    const result1 = throttler.shouldReport();
    const result2 = throttler.shouldReport();
    expect(result1).toBe(true);
    expect(result2).toBe(false);
  });

  it("handles multiple intervals correctly", () => {
    const throttler = new ProgressThrottler(100);
    expect(throttler.shouldReport(0)).toBe(true);
    expect(throttler.shouldReport(50)).toBe(false);
    expect(throttler.shouldReport(100)).toBe(true);
    expect(throttler.shouldReport(150)).toBe(false);
    expect(throttler.shouldReport(200)).toBe(true);
  });
});
