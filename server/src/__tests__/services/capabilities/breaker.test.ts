import { describe, it, expect } from "bun:test";
import { createBreaker } from "../../../services/capabilities/breaker.js";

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
});
