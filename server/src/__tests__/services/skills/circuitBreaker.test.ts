import { describe, it, expect } from "bun:test";
import { CircuitBreaker } from "../../../services/skills/circuitBreaker.js";

function makeFailingFn(): () => Promise<never> {
  return () => Promise.reject(new Error("boom"));
}

describe("CircuitBreaker", () => {
  it("starts closed and forwards successful calls", async () => {
    const cb = new CircuitBreaker("test");
    const result = await cb.call(async () => "ok", async () => "fallback");
    expect(result).toBe("ok");
    expect(cb.state).toBe("closed");
  });

  it("uses fallback when call fails, counts failure", async () => {
    const cb = new CircuitBreaker("test");
    const result = await cb.call(makeFailingFn(), async () => "fallback");
    expect(result).toBe("fallback");
    expect(cb.state).toBe("closed");
  });

  it("opens after 3 failures in 10s window", async () => {
    const cb = new CircuitBreaker("test", { threshold: 3, windowMs: 10_000 });
    for (let i = 0; i < 3; i++) {
      await cb.call(makeFailingFn(), async () => "fallback");
    }
    expect(cb.state).toBe("open");
  });

  it("short-circuits to fallback while open (no real call)", async () => {
    const cb = new CircuitBreaker("test", { threshold: 2, windowMs: 10_000 });
    await cb.call(makeFailingFn(), async () => "fallback");
    await cb.call(makeFailingFn(), async () => "fallback");
    expect(cb.state).toBe("open");

    let realCalled = false;
    const result = await cb.call(
      async () => { realCalled = true; return "ok"; },
      async () => "fallback",
    );
    expect(result).toBe("fallback");
    expect(realCalled).toBe(false);
  });

  it("transitions to half-open after openMs elapsed", async () => {
    const cb = new CircuitBreaker("test", { threshold: 1, openMs: 50 });
    await cb.call(makeFailingFn(), async () => "fallback");
    expect(cb.state).toBe("open");

    await new Promise((r) => setTimeout(r, 60));
    let realCalled = false;
    await cb.call(
      async () => { realCalled = true; return "ok"; },
      async () => "fallback",
    );
    expect(realCalled).toBe(true);
    expect(cb.state).toBe("closed");
  });

  it("half-open → open if probe fails", async () => {
    const cb = new CircuitBreaker("test", { threshold: 1, openMs: 50 });
    await cb.call(makeFailingFn(), async () => "fb");
    await new Promise((r) => setTimeout(r, 60));
    await cb.call(makeFailingFn(), async () => "fb");
    expect(cb.state).toBe("open");
  });

  it("old failures outside rolling window do not count", async () => {
    const cb = new CircuitBreaker("test", { threshold: 3, windowMs: 50 });
    await cb.call(makeFailingFn(), async () => "fb");
    await cb.call(makeFailingFn(), async () => "fb");
    await new Promise((r) => setTimeout(r, 60));
    await cb.call(makeFailingFn(), async () => "fb");
    expect(cb.state).toBe("closed");
  });

  it("reset() clears state", async () => {
    const cb = new CircuitBreaker("test", { threshold: 1 });
    await cb.call(makeFailingFn(), async () => "fb");
    expect(cb.state).toBe("open");
    cb.reset();
    expect(cb.state).toBe("closed");
  });
});
