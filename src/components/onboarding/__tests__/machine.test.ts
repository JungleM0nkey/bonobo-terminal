import { describe, it, expect } from "bun:test";
import { initialOnboardingState, initialStep, reducer } from "../machine.js";
import type { OnboardingState, Step } from "../machine.js";
import type { ServiceProbeResult } from "../../../types/capabilities.js";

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

describe("reducer — probe handling", () => {
  it("PROBE_COMPLETE during welcome caches results (no step change)", () => {
    const base = initialOnboardingState("first-run", true); // step=welcome
    const r: ServiceProbeResult[] = [
      { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 } as any, latencyMs: 5 },
    ];
    const next = reducer(base, {
      type: "PROBE_COMPLETE",
      hostname: "localhost",
      requestId: "rq1",
      results: r,
    });
    expect(next.step.kind).toBe("welcome");
    expect(next.cachedProbes["localhost"]?.results).toEqual(r);
    expect(next.cachedProbes["localhost"]?.requestId).toBe("rq1");
  });

  it("PROBE_COMPLETE during discover with matching requestId fills results", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "discover",
        hostname: "localhost",
        probing: true,
        requestId: "rq1",
        results: [],
        enabledKeys: new Set(),
      },
    };
    const r: ServiceProbeResult[] = [
      { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 } as any, latencyMs: 5 },
    ];
    const next = reducer(base, {
      type: "PROBE_COMPLETE",
      hostname: "localhost",
      requestId: "rq1",
      results: r,
    });
    if (next.step.kind !== "discover") throw new Error("expected discover");
    expect(next.step.probing).toBe(false);
    expect(next.step.results).toEqual(r);
    // Reachable services should be pre-checked
    expect(next.step.enabledKeys.has("ollama:11434")).toBe(true);
  });

  it("PROBE_COMPLETE during discover with stale requestId is dropped", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "discover",
        hostname: "localhost",
        probing: true,
        requestId: "rq-new",
        results: [],
        enabledKeys: new Set(),
      },
    };
    const next = reducer(base, {
      type: "PROBE_COMPLETE",
      hostname: "localhost",
      requestId: "rq-OLD",
      results: [],
    });
    expect(next).toEqual(base);
  });
});

describe("reducer — discover toggles + commit", () => {
  function discoverState(): OnboardingState {
    return {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "discover",
        hostname: "localhost",
        probing: false,
        requestId: "rq1",
        results: [],
        enabledKeys: new Set(["ollama:11434"]),
      },
    };
  }

  it("TOGGLE_SERVICE on adds to enabledKeys", () => {
    const next = reducer(discoverState(), { type: "TOGGLE_SERVICE", key: "qdrant:6333", on: true });
    if (next.step.kind !== "discover") throw new Error();
    expect(next.step.enabledKeys.has("qdrant:6333")).toBe(true);
    expect(next.step.enabledKeys.has("ollama:11434")).toBe(true);
  });

  it("TOGGLE_SERVICE off removes from enabledKeys", () => {
    const next = reducer(discoverState(), { type: "TOGGLE_SERVICE", key: "ollama:11434", on: false });
    if (next.step.kind !== "discover") throw new Error();
    expect(next.step.enabledKeys.has("ollama:11434")).toBe(false);
  });

  it("HOST_COMMITTED advances from discover to bind", () => {
    const next = reducer(discoverState(), { type: "HOST_COMMITTED", hostId: "h-new" });
    expect(next.step.kind).toBe("bind");
    if (next.step.kind !== "bind") throw new Error();
    expect(next.step.hostId).toBe("h-new");
    expect(next.history[next.history.length - 1].kind).toBe("discover");
  });
});
