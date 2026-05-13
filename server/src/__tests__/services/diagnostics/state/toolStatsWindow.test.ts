import { describe, it, expect } from "bun:test";
import { createToolStatsWindow } from "../../../../services/diagnostics/state/toolStatsWindow.js";

describe("toolStatsWindow", () => {
  it("records durations and reports n", () => {
    const w = createToolStatsWindow({ windowSize: 5 });
    w.record("exec_command", 10);
    w.record("exec_command", 20);
    expect(w.stats("exec_command")?.n).toBe(2);
  });

  it("computes p50 / p95 / avg", () => {
    const w = createToolStatsWindow({ windowSize: 10 });
    for (let i = 1; i <= 10; i++) w.record("t", i * 100);
    const s = w.stats("t");
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.n).toBe(10);
    expect(s.avg).toBe(550);
    expect(s.p50).toBeGreaterThanOrEqual(500);
    expect(s.p50).toBeLessThanOrEqual(600);
    expect(s.p95).toBeGreaterThanOrEqual(900);
  });

  it("evicts oldest beyond windowSize", () => {
    const w = createToolStatsWindow({ windowSize: 3 });
    w.record("t", 1);
    w.record("t", 2);
    w.record("t", 3);
    w.record("t", 4);
    expect(w.stats("t")?.n).toBe(3);
  });

  it("returns null for unknown tools", () => {
    const w = createToolStatsWindow({ windowSize: 3 });
    expect(w.stats("missing")).toBeNull();
  });
});
