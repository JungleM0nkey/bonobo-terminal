/**
 * DEVIATION: @testing-library/react is not installed in this project.
 * The project uses bun:test only and tests pure helper functions extracted from hooks.
 * renderHook-style tests are not feasible without adding a DOM test runtime dependency.
 *
 * Instead these tests cover:
 *   1. STORAGE_KEY exports as the expected constant.
 *   2. loadOrInit (exported for testability) falls back to initialOnboardingState when
 *      localStorage is absent (Bun has no global localStorage in test env).
 *   3. loadOrInit returns initial state for the requested mode/auth combination.
 *   4. loadOrInit falls back gracefully when given a corrupt localStorage value.
 *
 * The React hook wiring (useReducer + useEffect persist + storage event) will be
 * exercised end-to-end in Phase 3 step component tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { STORAGE_KEY, loadOrInit } from "../useOnboardingMachine.js";
import { PERSIST_VERSION, serializeState, initialOnboardingState } from "../machine.js";

// ---------------------------------------------------------------------------
// localStorage stub for Bun (no DOM — needs a manual in-memory Map)
// ---------------------------------------------------------------------------
const store = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
};

// Patch the global before tests run
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageStub,
  writable: true,
  configurable: true,
});

describe("STORAGE_KEY", () => {
  it('is "bonobo.onboarding.v1"', () => {
    expect(STORAGE_KEY).toBe("bonobo.onboarding.v1");
  });
});

describe("loadOrInit", () => {
  beforeEach(() => store.clear());
  afterEach(() => store.clear());

  it("returns initial state for first-run + no token when nothing in storage", () => {
    const s = loadOrInit("first-run", false);
    expect(s.step.kind).toBe("auth");
    expect(s.mode).toBe("first-run");
  });

  it("returns initial state for first-run + has token when nothing in storage", () => {
    const s = loadOrInit("first-run", true);
    expect(s.step.kind).toBe("welcome");
  });

  it("hydrates from a valid serialized state in localStorage", () => {
    const seed = initialOnboardingState("first-run", true);
    const withIdentity = {
      ...seed,
      step: { kind: "identity" as const, draft: { label: "L", hostname: "H" } },
    };
    store.set(STORAGE_KEY, serializeState(withIdentity));
    const s = loadOrInit("first-run", true);
    expect(s.step.kind).toBe("identity");
    if (s.step.kind === "identity") {
      expect(s.step.draft.label).toBe("L");
      expect(s.step.draft.hostname).toBe("H");
    }
  });

  it("falls back to initial state when localStorage contains corrupt JSON", () => {
    store.set(STORAGE_KEY, "{not json");
    const s = loadOrInit("first-run", true);
    expect(s.step.kind).toBe("welcome");
  });

  it("falls back to initial state on version mismatch", () => {
    const corrupt = JSON.stringify({
      version: PERSIST_VERSION + 99,
      mode: "first-run",
      step: { kind: "welcome" },
      history: [],
      cachedProbes: {},
      dismissed: false,
    });
    store.set(STORAGE_KEY, corrupt);
    const s = loadOrInit("first-run", true);
    // deserializeState returns null on version mismatch → falls back
    expect(s.step.kind).toBe("welcome");
  });
});
