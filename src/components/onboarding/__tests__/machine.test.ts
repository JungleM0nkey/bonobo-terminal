import { describe, it, expect } from "bun:test";
import { initialOnboardingState, initialStep, reducer, suggestionKey, gapKey, serializeState, deserializeState, PERSIST_VERSION } from "../machine.js";
import type { OnboardingState, Step } from "../machine.js";
import type { ModelGap } from "@bonobo/shared-schemas";
import type { ServiceProbeResult } from "../../../types/capabilities.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";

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

describe("reducer — bind step", () => {
  function bindState(suggestions: BindingSuggestion[] = []): OnboardingState {
    return {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "bind",
        hostId: "h-new",
        suggestions,
        accepted: new Set(),
        failures: {},
      },
    };
  }

  const SUG_EMBED: BindingSuggestion = {
    capability: "embed",
    hostId: "h-new",
    providerId: "ollama",
    port: 11434,
  };

  it("SUGGESTIONS_LOADED pre-checks unbound suggestions", () => {
    const next = reducer(bindState(), {
      type: "SUGGESTIONS_LOADED",
      suggestions: [SUG_EMBED],
    });
    if (next.step.kind !== "bind") throw new Error();
    expect(next.step.suggestions).toHaveLength(1);
    expect(next.step.accepted.has(suggestionKey(SUG_EMBED))).toBe(true);
  });

  it("SUGGESTIONS_LOADED does NOT pre-check already-bound suggestions", () => {
    const bound: BindingSuggestion = {
      ...SUG_EMBED,
      currentBinding: { hostId: "h-other", providerId: "ollama", label: "melmbox" },
    };
    const next = reducer(bindState(), {
      type: "SUGGESTIONS_LOADED",
      suggestions: [bound],
    });
    if (next.step.kind !== "bind") throw new Error();
    expect(next.step.accepted.has(suggestionKey(bound))).toBe(false);
  });

  it("SUGGESTIONS_LOADED empty auto-advances to models", () => {
    const next = reducer(bindState(), { type: "SUGGESTIONS_LOADED", suggestions: [] });
    expect(next.step.kind).toBe("models");
  });

  it("TOGGLE_SUGGESTION mutates accepted set", () => {
    const s = bindState([SUG_EMBED]);
    // pre-load
    const loaded = reducer(s, { type: "SUGGESTIONS_LOADED", suggestions: [SUG_EMBED] });
    const off = reducer(loaded, { type: "TOGGLE_SUGGESTION", key: suggestionKey(SUG_EMBED), on: false });
    if (off.step.kind !== "bind") throw new Error();
    expect(off.step.accepted.has(suggestionKey(SUG_EMBED))).toBe(false);
  });

  it("BINDINGS_COMMITTED with no failures advances to models", () => {
    const s = bindState([SUG_EMBED]);
    const next = reducer(s, { type: "BINDINGS_COMMITTED", failures: {} });
    expect(next.step.kind).toBe("models");
  });

  it("BINDINGS_COMMITTED with failures stays on bind and records them", () => {
    const s = bindState([SUG_EMBED]);
    const next = reducer(s, {
      type: "BINDINGS_COMMITTED",
      failures: { [suggestionKey(SUG_EMBED)]: "permission denied" },
    });
    if (next.step.kind !== "bind") throw new Error();
    expect(next.step.failures[suggestionKey(SUG_EMBED)]).toBe("permission denied");
  });
});

describe("reducer — models step", () => {
  function modelsState(gaps: ModelGap[] = []): OnboardingState {
    return {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "models",
        hostId: "h-new",
        gaps,
        installRunIds: {},
        hiddenGapKeys: new Set(),
      },
    };
  }

  const GAP: ModelGap = {
    capability: "embed",
    hostId: "h-new",
    providerId: "ollama",
    status: "missing-model",
    recommended: { repoId: "ollama:pplx-embed", rationale: "default" },
  };

  it("GAPS_LOADED empty auto-advances to done", () => {
    const next = reducer(modelsState(), { type: "GAPS_LOADED", gaps: [] });
    expect(next.step.kind).toBe("done");
  });

  it("GAPS_LOADED with gaps stays on models", () => {
    const next = reducer(modelsState(), { type: "GAPS_LOADED", gaps: [GAP] });
    if (next.step.kind !== "models") throw new Error();
    expect(next.step.gaps).toHaveLength(1);
  });

  it("INSTALL_STARTED records the runId", () => {
    const s = modelsState([GAP]);
    const loaded = reducer(s, { type: "GAPS_LOADED", gaps: [GAP] });
    const next = reducer(loaded, {
      type: "INSTALL_STARTED",
      gapKey: gapKey(GAP),
      runId: "run_1",
    });
    if (next.step.kind !== "models") throw new Error();
    expect(next.step.installRunIds[gapKey(GAP)]).toBe("run_1");
  });

  it("HIDE_GAP adds to hiddenGapKeys", () => {
    const s = modelsState([GAP]);
    const loaded = reducer(s, { type: "GAPS_LOADED", gaps: [GAP] });
    const next = reducer(loaded, { type: "HIDE_GAP", gapKey: gapKey(GAP) });
    if (next.step.kind !== "models") throw new Error();
    expect(next.step.hiddenGapKeys.has(gapKey(GAP))).toBe(true);
  });
});

describe("reducer — SKIP per-step", () => {
  it("SKIP from identity (first-run) goes to welcome via BACK semantics", () => {
    // In first-run, identity's "back/skip" returns to welcome since welcome is in history.
    const base = initialOnboardingState("first-run", true); // step=welcome
    const a = reducer(base, {
      type: "ENTER_STEP",
      step: { kind: "identity", draft: { label: "", hostname: "" } },
    });
    const next = reducer(a, { type: "SKIP" });
    expect(next.step.kind).toBe("welcome");
  });

  it("SKIP from identity (add-host) is a no-op (chrome handles close)", () => {
    const base = initialOnboardingState("add-host", true); // step=identity, no history
    const next = reducer(base, { type: "SKIP" });
    expect(next).toEqual(base);
  });

  it("SKIP from discover advances to done", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "discover",
        hostname: "localhost",
        probing: false,
        requestId: "r",
        results: [],
        enabledKeys: new Set(),
      },
    };
    const next = reducer(base, { type: "SKIP" });
    expect(next.step.kind).toBe("done");
  });

  it("SKIP from bind advances to models", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: { kind: "bind", hostId: "h", suggestions: [], accepted: new Set(), failures: {} },
    };
    const next = reducer(base, { type: "SKIP" });
    expect(next.step.kind).toBe("models");
  });

  it("SKIP from models advances to done", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "models",
        hostId: "h",
        gaps: [],
        installRunIds: {},
        hiddenGapKeys: new Set(),
      },
    };
    const next = reducer(base, { type: "SKIP" });
    expect(next.step.kind).toBe("done");
  });

  it("SKIP from done is a no-op", () => {
    const base: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: { kind: "done", hostId: "h", bindingsCount: 0 },
    };
    expect(reducer(base, { type: "SKIP" })).toEqual(base);
  });
});

describe("persistence", () => {
  it("serialize → deserialize roundtrips Sets as arrays", () => {
    const state: OnboardingState = {
      ...initialOnboardingState("first-run", true),
      step: {
        kind: "discover",
        hostname: "h",
        probing: false,
        requestId: "rq",
        results: [],
        enabledKeys: new Set(["a:1", "b:2"]),
      },
    };
    const json = serializeState(state);
    expect(typeof json).toBe("string");
    const back = deserializeState(json);
    expect(back).not.toBeNull();
    if (back!.step.kind !== "discover") throw new Error();
    expect(back!.step.enabledKeys.has("a:1")).toBe(true);
    expect(back!.step.enabledKeys.has("b:2")).toBe(true);
  });

  it("deserialize returns null on version mismatch", () => {
    const json = JSON.stringify({ version: 999, mode: "first-run", step: { kind: "welcome" } });
    expect(deserializeState(json)).toBeNull();
  });

  it("deserialize returns null on malformed JSON", () => {
    expect(deserializeState("{not json")).toBeNull();
  });

  it("PERSIST_VERSION is 1", () => {
    expect(PERSIST_VERSION).toBe(1);
  });
});
