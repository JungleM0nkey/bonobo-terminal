import { describe, it, expect } from "bun:test";
import { parseDuration } from "../../../../services/diagnostics/utils/duration.js";

describe("parseDuration", () => {
  it.each([
    ["5m",   5 * 60 * 1000],
    ["1h",   60 * 60 * 1000],
    ["24h",  24 * 60 * 60 * 1000],
    ["30s",  30 * 1000],
    ["7d",   7 * 24 * 60 * 60 * 1000],
    ["500ms", 500],
  ] as const)("parses %s", (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it("returns null on garbage", () => {
    expect(parseDuration("nope")).toBeNull();
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("5")).toBeNull();
  });
});
