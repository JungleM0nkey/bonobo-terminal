import { describe, it, expect } from "bun:test";
import { createDedupWindow } from "../../../../services/diagnostics/state/dedupWindow.js";

describe("dedupWindow", () => {
  it("treats first occurrence as a fresh insert", () => {
    const w = createDedupWindow({ windowMs: 1000 });
    const r = w.observe("fp1", 1000);
    expect(r).toEqual({ action: "insert", firstTs: 1000, count: 1 });
  });

  it("collapses repeats inside the window", () => {
    const w = createDedupWindow({ windowMs: 1000 });
    w.observe("fp1", 1000);
    const r = w.observe("fp1", 1500);
    expect(r.action).toBe("update");
    if (r.action === "update") {
      expect(r.count).toBe(2);
      expect(r.lastTs).toBe(1500);
    }
  });

  it("starts a new entry after the window expires", () => {
    const w = createDedupWindow({ windowMs: 1000 });
    w.observe("fp1", 1000);
    const r = w.observe("fp1", 2500);
    expect(r.action).toBe("insert");
  });

  it("sweep drops expired entries", () => {
    const w = createDedupWindow({ windowMs: 1000 });
    w.observe("fp1", 1000);
    w.observe("fp2", 1500);
    w.sweep(2200);
    expect(w.size()).toBe(1);
    w.sweep(2700);
    expect(w.size()).toBe(0);
  });
});
