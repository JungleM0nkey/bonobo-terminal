/**
 * Unit tests for config/limits.ts — env override behavior for UPDATE_CHECK_DEBOUNCE_MS.
 *
 * Bun's module cache is keyed by specifier; appending a query-string suffix
 * forces a fresh module load so each test sees env-vars applied at load time.
 */
import { describe, it, expect, afterEach } from "bun:test";

const LIMITS_MODULE = "../../config/limits.ts";

// Dynamic import with cache-busting query. TS can't statically resolve
// query-suffixed paths, so we go through a `any`-typed loader.
async function freshLimits(tag: string): Promise<{
  LIMITS: { updateCheckDebounceMs: number };
  UPDATE_CHECK_DEBOUNCE_MS: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loader: (s: string) => Promise<any> = (s) => import(s);
  return loader(`${LIMITS_MODULE}?t=${tag}`);
}

describe("LIMITS.updateCheckDebounceMs", () => {
  const originalEnv = process.env.UPDATE_CHECK_DEBOUNCE_MS;

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.UPDATE_CHECK_DEBOUNCE_MS;
    else process.env.UPDATE_CHECK_DEBOUNCE_MS = originalEnv;
  });

  it("defaults to 1 hour (60 * 60 * 1000 ms) when env var unset", async () => {
    delete process.env.UPDATE_CHECK_DEBOUNCE_MS;
    const mod = await freshLimits("default");
    expect(mod.LIMITS.updateCheckDebounceMs).toBe(60 * 60 * 1000);
    expect(mod.UPDATE_CHECK_DEBOUNCE_MS).toBe(60 * 60 * 1000);
  });

  it("respects UPDATE_CHECK_DEBOUNCE_MS env override", async () => {
    process.env.UPDATE_CHECK_DEBOUNCE_MS = "5000";
    const mod = await freshLimits("override");
    expect(mod.LIMITS.updateCheckDebounceMs).toBe(5000);
    expect(mod.UPDATE_CHECK_DEBOUNCE_MS).toBe(5000);
  });

  it("falls back to default on non-numeric env value", async () => {
    process.env.UPDATE_CHECK_DEBOUNCE_MS = "not-a-number";
    const mod = await freshLimits("bad");
    expect(mod.LIMITS.updateCheckDebounceMs).toBe(60 * 60 * 1000);
  });
});
