/**
 * Unit tests for LLMError class and error handling in llmService.
 */
import { describe, it, expect } from "bun:test";
import { LLMError } from "../../../services/llama/client/llmService.js";

describe("LLMError", () => {
  it("sets isRateLimit true for 429 status", () => {
    const err = new LLMError({
      message: "Rate limited",
      status: 429,
      retryAfter: 60,
      isRemote: true,
    });
    expect(err.isRateLimit).toBe(true);
    expect(err.status).toBe(429);
    expect(err.retryAfter).toBe(60);
    expect(err.isRemote).toBe(true);
    expect(err.message).toBe("Rate limited");
    expect(err.name).toBe("LLMError");
    expect(err instanceof Error).toBe(true);
  });

  it("sets isRateLimit false for non-429 status", () => {
    const err = new LLMError({
      message: "Server error",
      status: 500,
    });
    expect(err.isRateLimit).toBe(false);
    expect(err.status).toBe(500);
    expect(err.retryAfter).toBeNull();
    expect(err.isRemote).toBe(false);
  });

  it("defaults retryAfter to null and isRemote to false", () => {
    const err = new LLMError({
      message: "Bad request",
      status: 400,
    });
    expect(err.retryAfter).toBeNull();
    expect(err.isRemote).toBe(false);
  });

  it("preserves retryAfter when explicitly null", () => {
    const err = new LLMError({
      message: "Rate limited",
      status: 429,
      retryAfter: null,
    });
    expect(err.retryAfter).toBeNull();
    expect(err.isRateLimit).toBe(true);
  });
});
