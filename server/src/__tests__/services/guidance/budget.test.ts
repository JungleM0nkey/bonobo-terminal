import { describe, it, expect } from "bun:test";
import {
  enforceGuidanceBudget,
  GUIDANCE_TOTAL_CAP_CHARS,
} from "../../../services/guidance/budget.js";

function mkString(n: number): string { return "x".repeat(n); }

describe("enforceGuidanceBudget", () => {
  it("empty inputs produce empty sections", () => {
    const r = enforceGuidanceBudget([], []);
    expect(r.taskPatternSection).toEqual([]);
    expect(r.skillSection).toEqual([]);
  });

  it("small inputs pass through unchanged", () => {
    const r = enforceGuidanceBudget(["task1", "task2"], ["skill1"]);
    expect(r.taskPatternSection).toEqual(["task1", "task2"]);
    expect(r.skillSection).toEqual(["skill1"]);
  });

  it("built-in task patterns preserved when total would overflow", () => {
    const bigSkill = mkString(2000);
    const r = enforceGuidanceBudget(["task1"], [bigSkill]);
    expect(r.taskPatternSection).toEqual(["task1"]);
    const skillLen = r.skillSection.reduce((n, s) => n + s.length, 0);
    expect(skillLen + "task1".length).toBeLessThanOrEqual(GUIDANCE_TOTAL_CAP_CHARS);
  });

  it("skills truncate tail-first (assumed score-sorted by caller)", () => {
    const s1 = mkString(1500);
    const s2 = mkString(1500);
    const r = enforceGuidanceBudget([], [s1, s2]);
    expect(r.skillSection).toHaveLength(1);
    expect(r.skillSection[0]).toBe(s1);
  });

  it("single oversized skill is truncated at newline with ellipsis", () => {
    const big = "line1\n".repeat(1000);
    const r = enforceGuidanceBudget([], [big]);
    expect(r.skillSection).toHaveLength(1);
    const s = r.skillSection[0];
    expect(s.length).toBeLessThanOrEqual(GUIDANCE_TOTAL_CAP_CHARS);
    expect(s.endsWith("…")).toBe(true);
  });

  it("built-in section capped at its own 600-tok limit", () => {
    const big = mkString(5000);
    const r = enforceGuidanceBudget([big], []);
    expect(r.taskPatternSection).toHaveLength(1);
    expect(r.taskPatternSection[0].length).toBeLessThanOrEqual(2100);
  });
});
