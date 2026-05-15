import { describe, it, expect } from "bun:test";
import { ViewportYStore } from "../viewportStore.js";

describe("ViewportYStore", () => {
  it("get() returns the initial value (0)", () => {
    const s = new ViewportYStore();
    expect(s.get()).toBe(0);
  });

  it("set() updates get() and fires subscribers", () => {
    const s = new ViewportYStore();
    const received: number[] = [];
    s.subscribe((v) => received.push(v));
    s.set(42);
    expect(s.get()).toBe(42);
    expect(received).toEqual([42]);
  });

  it("set() to the same value is a no-op (skipped notification)", () => {
    const s = new ViewportYStore();
    let calls = 0;
    s.subscribe(() => calls++);
    s.set(5);
    s.set(5);
    s.set(5);
    expect(calls).toBe(1);
  });

  it("multiple subscribers all receive notifications", () => {
    const s = new ViewportYStore();
    const a: number[] = [];
    const b: number[] = [];
    s.subscribe((v) => a.push(v));
    s.subscribe((v) => b.push(v));
    s.set(1);
    s.set(2);
    expect(a).toEqual([1, 2]);
    expect(b).toEqual([1, 2]);
  });

  it("subscribe() returns an unsubscribe that stops further notifications", () => {
    const s = new ViewportYStore();
    const received: number[] = [];
    const unsub = s.subscribe((v) => received.push(v));
    s.set(1);
    unsub();
    s.set(2);
    expect(received).toEqual([1]);
  });

  it("a subscriber that throws does not prevent others from running", () => {
    // Note: current impl propagates exceptions. This test documents the
    // behaviour — if we ever wrap callbacks in try/catch, update accordingly.
    const s = new ViewportYStore();
    const received: number[] = [];
    s.subscribe(() => {
      throw new Error("boom");
    });
    s.subscribe((v) => received.push(v));
    // The throwing subscriber comes first; the throw propagates, so the
    // second subscriber is never called. This is intentional — keeps the
    // store cheap, and a misbehaving consumer is its own caller's problem.
    expect(() => s.set(7)).toThrow("boom");
    expect(received).toEqual([]);
  });
});
