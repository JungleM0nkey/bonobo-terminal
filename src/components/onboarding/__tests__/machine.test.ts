import { describe, it, expect } from "bun:test";
import { initialOnboardingState, initialStep, reducer } from "../machine.js";
import type { OnboardingState, Step } from "../machine.js";

describe("initialStep", () => {
  it("returns auth when first-run and no token", () => {
    expect(initialStep("first-run", false).kind).toBe("auth");
  });
  it("returns welcome when first-run and has token", () => {
    expect(initialStep("first-run", true).kind).toBe("welcome");
  });
  it("returns identity when add-host (regardless of token)", () => {
    expect(initialStep("add-host", false).kind).toBe("identity");
    expect(initialStep("add-host", true).kind).toBe("identity");
  });
});

describe("initialOnboardingState", () => {
  it("first-run + no token → auth step, empty caches", () => {
    const s = initialOnboardingState("first-run", false);
    expect(s.mode).toBe("first-run");
    expect(s.step.kind).toBe("auth");
    expect(s.history).toEqual([]);
    expect(s.dismissed).toBe(false);
    expect(s.cachedProbes).toEqual({});
  });
  it("add-host → identity with blank draft", () => {
    const s = initialOnboardingState("add-host", true);
    expect(s.step.kind).toBe("identity");
    if (s.step.kind === "identity") {
      expect(s.step.draft).toEqual({ label: "", hostname: "" });
    }
  });
});

describe("reducer — navigation", () => {
  const base = initialOnboardingState("first-run", true);

  it("ENTER_STEP pushes the current step onto history", () => {
    const next = reducer(base, {
      type: "ENTER_STEP",
      step: { kind: "identity", draft: { label: "", hostname: "" } },
    });
    expect(next.step.kind).toBe("identity");
    expect(next.history).toHaveLength(1);
    expect(next.history[0].kind).toBe("welcome");
  });

  it("BACK pops history and restores prior step", () => {
    const a = reducer(base, {
      type: "ENTER_STEP",
      step: { kind: "identity", draft: { label: "", hostname: "" } },
    });
    const b = reducer(a, { type: "BACK" });
    expect(b.step.kind).toBe("welcome");
    expect(b.history).toHaveLength(0);
  });

  it("BACK at entry step is a no-op", () => {
    const b = reducer(base, { type: "BACK" });
    expect(b).toEqual(base);
  });

  it("DISMISS sets dismissed=true", () => {
    const b = reducer(base, { type: "DISMISS" });
    expect(b.dismissed).toBe(true);
  });

  it("RESET_TO_IDENTITY clears history and returns to blank identity", () => {
    // Simulate being on `bind`
    const fakeBind: Step = {
      kind: "bind",
      hostId: "h-gone",
      suggestions: [],
      accepted: new Set(),
      failures: {},
    };
    const s: OnboardingState = { ...base, step: fakeBind, history: [base.step] };
    const next = reducer(s, { type: "RESET_TO_IDENTITY" });
    expect(next.step.kind).toBe("identity");
    if (next.step.kind === "identity") {
      expect(next.step.draft).toEqual({ label: "", hostname: "" });
    }
    expect(next.history).toEqual([]);
  });
});
