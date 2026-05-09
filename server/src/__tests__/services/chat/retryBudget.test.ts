import { describe, expect, test } from "bun:test";
import { RetryBudget } from "../../../services/chat/shared/retryBudget.js";

describe("RetryBudget", () => {
  test("fresh budget: tryNudge() returns true and toggles hasNudgeBudget()", () => {
    const budget = new RetryBudget();
    expect(budget.hasNudgeBudget()).toBe(true);
    expect(budget.tryNudge()).toBe(true);
    expect(budget.hasNudgeBudget()).toBe(false);
  });

  test("second tryNudge() returns false", () => {
    const budget = new RetryBudget();
    expect(budget.tryNudge()).toBe(true);
    expect(budget.tryNudge()).toBe(false);
  });

  test("truncation budget is independent of nudge budget", () => {
    const budget = new RetryBudget();
    expect(budget.tryNudge()).toBe(true);
    expect(budget.hasTruncationBudget()).toBe(true);
    expect(budget.tryTruncation()).toBe(true);
    expect(budget.hasTruncationBudget()).toBe(false);
    expect(budget.tryTruncation()).toBe(false);
  });

  test("hasNudgeBudget() returns false after tryNudge() consumed", () => {
    const budget = new RetryBudget();
    budget.tryNudge();
    expect(budget.hasNudgeBudget()).toBe(false);
  });
});
