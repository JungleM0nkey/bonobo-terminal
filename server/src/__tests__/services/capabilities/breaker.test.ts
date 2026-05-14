import { describe, it, expect } from "bun:test";
import { createBreaker, type BreakerState } from "../../../services/capabilities/breaker.js";

describe("circuit breaker", () => {
  it("starts closed", () => {
    const b = createBreaker({ now: () => 0 });
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("opens after 5 failures within 60s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) {
      b.recordFailure("host", "ollama");
      t += 1000; // 1s apart, all within 60s
    }
    expect(b.state("host", "ollama")).toBe("open");
  });

  it("does NOT open if 5 failures span more than 60s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) {
      b.recordFailure("host", "ollama");
      t += 20_000; // 20s apart — 5th failure is at t=80s, window only sees recent
    }
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("transitions open → half-open after 30s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    expect(b.state("host", "ollama")).toBe("open");
    t += 30_000;
    expect(b.state("host", "ollama")).toBe("half-open");
  });

  it("half-open → closed on success", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    t += 30_000;
    b.recordSuccess("host", "ollama");
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("half-open → open on failure resets the 30s timer", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    t += 30_000;
    expect(b.state("host", "ollama")).toBe("half-open");
    b.recordFailure("host", "ollama");
    expect(b.state("host", "ollama")).toBe("open");
    t += 29_000;
    expect(b.state("host", "ollama")).toBe("open");
    t += 1_001;
    expect(b.state("host", "ollama")).toBe("half-open");
  });

  it("tracks (hostId, providerId) tuples independently", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("h1", "ollama"); t += 1000; }
    expect(b.state("h1", "ollama")).toBe("open");
    expect(b.state("h2", "ollama")).toBe("closed");
    expect(b.state("h1", "qdrant")).toBe("closed");
  });

  it("retryAt reflects the open expiry", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    // 5th failure at t=4000; open until 4000 + 30000 = 34000
    expect(b.retryAt("host", "ollama")?.getTime()).toBe(34_000);
  });

  it("calls onTransition closed → open after 5 failures", () => {
    const calls: Array<{ host: string; provider: string; state: BreakerState }> = [];
    let t = 0;
    const b = createBreaker({
      now: () => t,
      onTransition: (h, p, s) => calls.push({ host: h, provider: p, state: s }),
    });
    for (let i = 0; i < 5; i++) { b.recordFailure("h", "p"); t += 1000; }
    expect(calls).toContainEqual({ host: "h", provider: "p", state: "open" });
  });

  it("calls onTransition open → half-open after 30s (observed via state())", () => {
    const calls: Array<{ state: BreakerState }> = [];
    let t = 0;
    const b = createBreaker({
      now: () => t,
      onTransition: (_h, _p, s) => calls.push({ state: s }),
    });
    for (let i = 0; i < 5; i++) { b.recordFailure("h", "p"); t += 1000; }
    expect(calls.at(-1)).toEqual({ state: "open" });
    t += 30_000;
    b.state("h", "p"); // observe — triggers auto-transition
    expect(calls.at(-1)).toEqual({ state: "half-open" });
  });

  it("does not double-emit on repeated state() reads", () => {
    const calls: Array<unknown> = [];
    let t = 0;
    const b = createBreaker({
      now: () => t,
      onTransition: () => calls.push(1),
    });
    for (let i = 0; i < 5; i++) { b.recordFailure("h", "p"); t += 1000; }
    const before = calls.length;
    b.state("h", "p");
    b.state("h", "p");
    b.state("h", "p");
    expect(calls.length).toBe(before); // no new transitions
  });
});
