import { describe, it, expect } from "bun:test";
import { initialOnboardingState, initialStep } from "../machine.js";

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
