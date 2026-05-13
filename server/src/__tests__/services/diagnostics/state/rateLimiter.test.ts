import { describe, it, expect } from "bun:test";
import { createRateLimiter } from "../../../../services/diagnostics/state/rateLimiter.js";

describe("rateLimiter (token bucket)", () => {
  it("allows up to burst then denies", () => {
    const rl = createRateLimiter({ ratePerSec: 50, burst: 5 });
    for (let i = 0; i < 5; i++) expect(rl.allow("src", 1000)).toBe(true);
    expect(rl.allow("src", 1000)).toBe(false);
  });

  it("refills tokens over time", () => {
    const rl = createRateLimiter({ ratePerSec: 10, burst: 5 });
    for (let i = 0; i < 5; i++) rl.allow("src", 1000);
    expect(rl.allow("src", 1000)).toBe(false);
    expect(rl.allow("src", 1500)).toBe(true);
  });

  it("isolates buckets by source", () => {
    const rl = createRateLimiter({ ratePerSec: 50, burst: 2 });
    expect(rl.allow("a", 1000)).toBe(true);
    expect(rl.allow("a", 1000)).toBe(true);
    expect(rl.allow("a", 1000)).toBe(false);
    expect(rl.allow("b", 1000)).toBe(true);
  });
});
