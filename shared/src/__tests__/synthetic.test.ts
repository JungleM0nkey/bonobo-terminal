/**
 * Round-trip tests for synthetic endpoint schemas.
 */

import { describe, expect, test } from "bun:test";
import {
  SyntheticStatusSchema,
  ProviderStatusSchema,
  ProviderUsageSchema,
} from "../synthetic.js";

describe("SyntheticStatusSchema", () => {
  test("accepts connected with quota", () => {
    const fixture = {
      connected: true,
      quota: { limit: 1000, requests: 42, renewsAt: "2026-05-01T00:00:00Z" },
    };
    const result = SyntheticStatusSchema.parse(fixture);
    expect(result.connected).toBe(true);
    expect(result.quota?.limit).toBe(1000);
  });

  test("accepts disconnected with error and no quota", () => {
    const result = SyntheticStatusSchema.parse({ connected: false, error: "Unreachable", quota: null });
    expect(result.connected).toBe(false);
  });

  test("accepts minimal (no quota field)", () => {
    expect(() => SyntheticStatusSchema.parse({ connected: true })).not.toThrow();
  });

  test("rejects missing connected", () => {
    const result = SyntheticStatusSchema.safeParse({ quota: null });
    expect(result.success).toBe(false);
  });

  test("passes through unknown fields", () => {
    const result = SyntheticStatusSchema.parse({ connected: true, extra: "ok" });
    expect((result as Record<string, unknown>).extra).toBe("ok");
  });
});

describe("ProviderStatusSchema", () => {
  test("accepts full object with needsKey", () => {
    const result = ProviderStatusSchema.parse({
      connected: false,
      needsKey: true,
      error: "Missing API key",
    });
    expect(result.needsKey).toBe(true);
  });

  test("accepts minimal (connected only)", () => {
    expect(() => ProviderStatusSchema.parse({ connected: true })).not.toThrow();
  });

  test("rejects missing connected", () => {
    expect(ProviderStatusSchema.safeParse({ error: "oops" }).success).toBe(false);
  });
});

describe("ProviderUsageSchema", () => {
  test("accepts valid usage", () => {
    const result = ProviderUsageSchema.parse({
      spent: 1.23,
      budget: 10.0,
      inputTokens: 50000,
      outputTokens: 12000,
    });
    expect(result.spent).toBe(1.23);
  });

  test("rejects missing budget", () => {
    expect(ProviderUsageSchema.safeParse({ spent: 1, inputTokens: 1, outputTokens: 1 }).success).toBe(false);
  });
});
