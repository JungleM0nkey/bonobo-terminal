import { describe, it, expect } from "bun:test";
import { retryWithBackoff } from "../../../services/downloadCoordinator/retryWithBackoff.js";

describe("retryWithBackoff", () => {
  it("returns result on first successful attempt", async () => {
    const fn = async () => "success";
    const result = await retryWithBackoff(fn, {
      maxAttempts: 3,
      initialDelayMs: 100,
      backoffMultiplier: 2,
    });
    expect(result).toBe("success");
  });

  it("retries on failure and succeeds on second attempt", async () => {
    let attempts = 0;
    const fn = async () => {
      attempts++;
      if (attempts === 1) throw new Error("first failed");
      return "success";
    };

    const sleepCalls: number[] = [];
    const mockSleep = async (ms: number) => {
      sleepCalls.push(ms);
    };

    const result = await retryWithBackoff(fn, {
      maxAttempts: 3,
      initialDelayMs: 100,
      backoffMultiplier: 2,
      sleep: mockSleep,
    });

    expect(result).toBe("success");
    expect(attempts).toBe(2);
    expect(sleepCalls).toEqual([100]);
  });

  it("throws the last error after maxAttempts", async () => {
    const fn = async () => {
      throw new Error("always fails");
    };

    const mockSleep = async () => {};

    let thrownError: Error | null = null;
    try {
      await retryWithBackoff(fn, {
        maxAttempts: 3,
        initialDelayMs: 100,
        backoffMultiplier: 2,
        sleep: mockSleep,
      });
    } catch (e) {
      thrownError = e as Error;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError?.message).toBe("always fails");
  });

  it("applies exponential backoff between attempts", async () => {
    let attempts = 0;
    const fn = async () => {
      attempts++;
      if (attempts < 4) throw new Error("fail");
      return "success";
    };

    const sleepCalls: number[] = [];
    const mockSleep = async (ms: number) => {
      sleepCalls.push(ms);
    };

    const result = await retryWithBackoff(fn, {
      maxAttempts: 4,
      initialDelayMs: 100,
      backoffMultiplier: 2,
      sleep: mockSleep,
    });

    expect(result).toBe("success");
    expect(sleepCalls).toEqual([100, 200, 400]);
  });

  it("throws AbortError if signal is already aborted before first call", async () => {
    const controller = new AbortController();
    controller.abort();

    const fn = async () => {
      throw new Error("should not be called");
    };

    let thrownError: Error | null = null;
    try {
      await retryWithBackoff(fn, {
        maxAttempts: 3,
        initialDelayMs: 100,
        backoffMultiplier: 2,
        signal: controller.signal,
      });
    } catch (e) {
      thrownError = e as Error;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError?.name).toBe("AbortError");
  });

  it("throws AbortError if signal is aborted between attempts", async () => {
    let attempts = 0;
    const fn = async () => {
      attempts++;
      throw new Error("fail");
    };

    const controller = new AbortController();
    const mockSleep = async () => {
      controller.abort();
    };

    let thrownError: Error | null = null;
    try {
      await retryWithBackoff(fn, {
        maxAttempts: 5,
        initialDelayMs: 100,
        backoffMultiplier: 2,
        sleep: mockSleep,
        signal: controller.signal,
      });
    } catch (e) {
      thrownError = e as Error;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError?.name).toBe("AbortError");
    expect(attempts).toBe(1);
  });

  it("does not call sleep on the last failed attempt", async () => {
    let attempts = 0;
    const fn = async () => {
      attempts++;
      throw new Error("fail");
    };

    const sleepCalls: number[] = [];
    const mockSleep = async (ms: number) => {
      sleepCalls.push(ms);
    };

    let thrownError: Error | null = null;
    try {
      await retryWithBackoff(fn, {
        maxAttempts: 3,
        initialDelayMs: 100,
        backoffMultiplier: 2,
        sleep: mockSleep,
      });
    } catch (e) {
      thrownError = e as Error;
    }

    expect(thrownError).not.toBeNull();
    expect(sleepCalls).toEqual([100, 200]);
  });

  it("uses default setTimeout-based sleep when sleep is not provided", async () => {
    let attempts = 0;
    const fn = async () => {
      attempts++;
      if (attempts < 2) throw new Error("fail once");
      return "success";
    };

    const start = Date.now();
    const result = await retryWithBackoff(fn, {
      maxAttempts: 3,
      initialDelayMs: 10,
      backoffMultiplier: 2,
    });

    const elapsed = Date.now() - start;
    expect(result).toBe("success");
    expect(attempts).toBe(2);
    expect(elapsed).toBeGreaterThanOrEqual(10);
  });
});
