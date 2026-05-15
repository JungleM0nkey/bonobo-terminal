// src/components/memory-graph/__tests__/metaFormat.test.ts
import { describe, it, expect } from "bun:test";
import {
  formatAbsolute,
  formatDuration,
  formatRelative,
  formatTokens,
  formatTokensPerSec,
} from "../metaFormat.js";

describe("formatDuration", () => {
  it("returns empty for null/undefined/negative", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(undefined)).toBe("");
    expect(formatDuration(-5)).toBe("");
    expect(formatDuration(NaN)).toBe("");
  });
  it("formats sub-second as ms", () => {
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(8)).toBe("8ms");
    expect(formatDuration(350)).toBe("350ms");
    expect(formatDuration(999)).toBe("999ms");
  });
  it("formats single-digit seconds with one decimal", () => {
    expect(formatDuration(1234)).toBe("1.2s");
    expect(formatDuration(9499)).toBe("9.5s");
  });
  it("formats double-digit seconds as integers", () => {
    expect(formatDuration(12_345)).toBe("12s");
    expect(formatDuration(59_999)).toBe("60s");
  });
  it("formats minutes with seconds remainder", () => {
    expect(formatDuration(60_000)).toBe("1m");
    expect(formatDuration(65_000)).toBe("1m 5s");
    expect(formatDuration(125_000)).toBe("2m 5s");
  });
  it("collapses to minutes-only past an hour", () => {
    expect(formatDuration(3_725_000)).toBe("62m");
  });
});

describe("formatRelative", () => {
  const now = 1_700_000_000_000; // fixed reference
  it("returns 'now' under a minute", () => {
    expect(formatRelative(now - 30_000, now)).toBe("now");
    expect(formatRelative(now, now)).toBe("now");
  });
  it("returns minutes for sub-hour", () => {
    expect(formatRelative(now - 5 * 60_000, now)).toBe("5m ago");
  });
  it("returns hours for sub-day", () => {
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe("3h ago");
  });
  it("returns days for sub-week", () => {
    expect(formatRelative(now - 3 * 86_400_000, now)).toBe("3d ago");
  });
  it("falls back to date string past a week", () => {
    const result = formatRelative(now - 30 * 86_400_000, now);
    expect(result).not.toMatch(/ago$/);
    expect(result.length).toBeGreaterThan(0);
  });
  it("returns empty for nullish", () => {
    expect(formatRelative(undefined)).toBe("");
    expect(formatRelative(null)).toBe("");
  });
});

describe("formatAbsolute", () => {
  it("returns a locale string for a timestamp", () => {
    const result = formatAbsolute(1_700_000_000_000);
    expect(result.length).toBeGreaterThan(0);
  });
  it("returns empty for nullish", () => {
    expect(formatAbsolute(undefined)).toBe("");
    expect(formatAbsolute(null)).toBe("");
  });
});

describe("formatTokens", () => {
  it("returns empty for invalid", () => {
    expect(formatTokens(undefined)).toBe("");
    expect(formatTokens(-1)).toBe("");
  });
  it("formats small counts plainly", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(845)).toBe("845");
  });
  it("formats thousands with one decimal under 10k", () => {
    expect(formatTokens(1234)).toBe("1.2k");
    expect(formatTokens(9999)).toBe("10.0k");
  });
  it("formats thousands as integers past 10k", () => {
    expect(formatTokens(12_345)).toBe("12k");
    expect(formatTokens(999_000)).toBe("999k");
  });
  it("formats millions with one decimal", () => {
    expect(formatTokens(1_500_000)).toBe("1.5M");
  });
});

describe("formatTokensPerSec", () => {
  it("returns empty for non-positive", () => {
    expect(formatTokensPerSec(0)).toBe("");
    expect(formatTokensPerSec(undefined)).toBe("");
    expect(formatTokensPerSec(-3)).toBe("");
  });
  it("shows one decimal under 100", () => {
    expect(formatTokensPerSec(8.4)).toBe("8.4 t/s");
    expect(formatTokensPerSec(42.7)).toBe("42.7 t/s");
  });
  it("rounds to integer at or above 100", () => {
    expect(formatTokensPerSec(125.6)).toBe("126 t/s");
  });
});
