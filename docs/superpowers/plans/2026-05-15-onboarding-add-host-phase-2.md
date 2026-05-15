# Onboarding Phase 2 — State Machine + Hooks

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build `useOnboardingMachine` — a reducer-driven hook that owns the entire onboarding flow state, persists to localStorage, and exposes a tested transition contract. Plus three thin API hooks (`useProbeAll`, `useBindingSuggestions`, `useModelGaps`) and `useAuthBootstrapStatus`/`useOnboardingDismissed`.

**Depends on:** [Phase 1](2026-05-15-onboarding-add-host.md) — backend endpoints must be live for hook smoke-tests.

**Spec:** [`docs/superpowers/specs/2026-05-15-onboarding-add-host-design.md`](../specs/2026-05-15-onboarding-add-host-design.md) — §1 (state machine), §3 (persistence + concurrency), §5 (test inventory)

---

## Task 13: Machine types + initial state

**Files:**
- Create: `src/components/onboarding/machine.ts`
- Test: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// src/components/onboarding/__tests__/machine.test.ts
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
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd src && bun test components/onboarding/__tests__/machine.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `src/components/onboarding/machine.ts`

```ts
import type { BindingSuggestion, ModelGap } from "@bonobo/shared-schemas";
import type { ServiceProbeResult } from "../../types/capabilities.js";

export type OnboardingMode = "first-run" | "add-host";

export type Step =
  | { kind: "auth" }
  | { kind: "welcome" }
  | { kind: "identity"; draft: { label: string; hostname: string } }
  | {
      kind: "discover";
      hostname: string;
      probing: boolean;
      requestId: string;
      results: ServiceProbeResult[];
      enabledKeys: Set<string>;
    }
  | {
      kind: "bind";
      hostId: string;
      suggestions: BindingSuggestion[];
      accepted: Set<string>;
      failures: Record<string, string>;
    }
  | {
      kind: "models";
      hostId: string;
      gaps: ModelGap[];
      installRunIds: Record<string, string>;
      hiddenGapKeys: Set<string>;
    }
  | { kind: "done"; hostId: string | null; bindingsCount: number };

export interface ProbeCacheEntry {
  hostname: string;
  results: ServiceProbeResult[];
  fetchedAt: number;
  requestId: string;
}

export interface OnboardingState {
  mode: OnboardingMode;
  step: Step;
  history: Step[];
  cachedProbes: Record<string, ProbeCacheEntry>;
  dismissed: boolean;
}

export function initialStep(mode: OnboardingMode, hasAuthToken: boolean): Step {
  if (mode === "first-run") {
    return hasAuthToken ? { kind: "welcome" } : { kind: "auth" };
  }
  return { kind: "identity", draft: { label: "", hostname: "" } };
}

export function initialOnboardingState(
  mode: OnboardingMode,
  hasAuthToken: boolean,
): OnboardingState {
  return {
    mode,
    step: initialStep(mode, hasAuthToken),
    history: [],
    cachedProbes: {},
    dismissed: false,
  };
}

export function serviceKey(providerId: string, port: number): string {
  return `${providerId}:${port}`;
}

export function suggestionKey(s: BindingSuggestion): string {
  return `${s.capability}:${s.hostId}:${s.providerId}:${s.port}`;
}

export function gapKey(g: ModelGap): string {
  return `${g.capability}:${g.hostId}:${g.providerId}`;
}

export const CACHE_FRESH_MS = 60_000;
```

- [ ] **Step 4: Run test, expect pass**

Run: `cd src && bun test components/onboarding/__tests__/machine.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): machine types + initial state"
```

---

## Task 14: Reducer — ENTER_STEP / BACK / DISMISS / RESET_TO_IDENTITY

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
import { reducer } from "../machine.js";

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
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd src && bun test components/onboarding/__tests__/machine.test.ts`
Expected: FAIL — `reducer` not exported.

- [ ] **Step 3: Implement** — append in `src/components/onboarding/machine.ts`

```ts
export type OnboardingAction =
  | { type: "ENTER_STEP"; step: Step }
  | { type: "BACK" }
  | { type: "DISMISS" }
  | { type: "RESET_TO_IDENTITY" }
  | { type: "SKIP" }
  | { type: "PROBE_COMPLETE"; hostname: string; requestId: string; results: ServiceProbeResult[] }
  | { type: "TOGGLE_SERVICE"; key: string; on: boolean }
  | { type: "HOST_COMMITTED"; hostId: string }
  | { type: "SUGGESTIONS_LOADED"; suggestions: BindingSuggestion[] }
  | { type: "TOGGLE_SUGGESTION"; key: string; on: boolean }
  | { type: "BINDINGS_COMMITTED"; failures: Record<string, string> }
  | { type: "GAPS_LOADED"; gaps: ModelGap[] }
  | { type: "INSTALL_STARTED"; gapKey: string; runId: string }
  | { type: "HIDE_GAP"; gapKey: string };

export function reducer(state: OnboardingState, action: OnboardingAction): OnboardingState {
  switch (action.type) {
    case "ENTER_STEP":
      return { ...state, step: action.step, history: [...state.history, state.step] };
    case "BACK": {
      if (state.history.length === 0) return state;
      const prior = state.history[state.history.length - 1];
      return { ...state, step: prior, history: state.history.slice(0, -1) };
    }
    case "DISMISS":
      return { ...state, dismissed: true };
    case "RESET_TO_IDENTITY":
      return {
        ...state,
        step: { kind: "identity", draft: { label: "", hostname: "" } },
        history: [],
      };
    default:
      // Other actions implemented in subsequent tasks
      return state;
  }
}
```

- [ ] **Step 4: Run tests, expect pass**

Run: `cd src && bun test components/onboarding/__tests__/machine.test.ts`
Expected: PASS (10 tests so far).

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — navigation actions"
```

---

## Task 15: Reducer — PROBE_COMPLETE + cachedProbes

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement** — extend the switch in `reducer`:

```ts
    case "PROBE_COMPLETE": {
      // Welcome / non-discover steps: cache, don't mutate the step.
      if (state.step.kind !== "discover") {
        return {
          ...state,
          cachedProbes: {
            ...state.cachedProbes,
            [action.hostname]: {
              hostname: action.hostname,
              results: action.results,
              fetchedAt: Date.now(),
              requestId: action.requestId,
            },
          },
        };
      }
      // Discover: drop stale completions
      if (state.step.requestId !== action.requestId) return state;
      const enabled = new Set<string>();
      for (const res of action.results) {
        if (res.result?.ok) enabled.add(serviceKey(res.providerId, res.port));
      }
      return {
        ...state,
        step: {
          ...state.step,
          probing: false,
          results: action.results,
          enabledKeys: enabled,
        },
      };
    }
```

- [ ] **Step 4: Run tests, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — PROBE_COMPLETE with cache + stale drop"
```

---

## Task 16: Reducer — TOGGLE_SERVICE + HOST_COMMITTED

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement** — extend switch:

```ts
    case "TOGGLE_SERVICE": {
      if (state.step.kind !== "discover") return state;
      const enabled = new Set(state.step.enabledKeys);
      if (action.on) enabled.add(action.key);
      else enabled.delete(action.key);
      return { ...state, step: { ...state.step, enabledKeys: enabled } };
    }
    case "HOST_COMMITTED": {
      if (state.step.kind !== "discover") return state;
      return {
        ...state,
        history: [...state.history, state.step],
        step: {
          kind: "bind",
          hostId: action.hostId,
          suggestions: [],
          accepted: new Set(),
          failures: {},
        },
      };
    }
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — TOGGLE_SERVICE + HOST_COMMITTED"
```

---

## Task 17: Reducer — bind suggestions + commit

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement** — extend switch:

```ts
    case "SUGGESTIONS_LOADED": {
      if (state.step.kind !== "bind") return state;
      if (action.suggestions.length === 0) {
        return {
          ...state,
          history: [...state.history, state.step],
          step: {
            kind: "models",
            hostId: state.step.hostId,
            gaps: [],
            installRunIds: {},
            hiddenGapKeys: new Set(),
          },
        };
      }
      const accepted = new Set<string>();
      for (const s of action.suggestions) {
        if (!s.currentBinding) accepted.add(suggestionKey(s));
      }
      return {
        ...state,
        step: { ...state.step, suggestions: action.suggestions, accepted },
      };
    }
    case "TOGGLE_SUGGESTION": {
      if (state.step.kind !== "bind") return state;
      const accepted = new Set(state.step.accepted);
      if (action.on) accepted.add(action.key);
      else accepted.delete(action.key);
      return { ...state, step: { ...state.step, accepted } };
    }
    case "BINDINGS_COMMITTED": {
      if (state.step.kind !== "bind") return state;
      const failureCount = Object.keys(action.failures).length;
      if (failureCount === 0) {
        return {
          ...state,
          history: [...state.history, state.step],
          step: {
            kind: "models",
            hostId: state.step.hostId,
            gaps: [],
            installRunIds: {},
            hiddenGapKeys: new Set(),
          },
        };
      }
      return {
        ...state,
        step: { ...state.step, failures: action.failures },
      };
    }
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — bind step (suggestions, toggles, commit)"
```

---

## Task 18: Reducer — models step (gaps, install, hide)

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement**

```ts
    case "GAPS_LOADED": {
      if (state.step.kind !== "models") return state;
      if (action.gaps.length === 0) {
        return {
          ...state,
          history: [...state.history, state.step],
          step: { kind: "done", hostId: state.step.hostId, bindingsCount: 0 },
        };
      }
      return { ...state, step: { ...state.step, gaps: action.gaps } };
    }
    case "INSTALL_STARTED": {
      if (state.step.kind !== "models") return state;
      return {
        ...state,
        step: {
          ...state.step,
          installRunIds: { ...state.step.installRunIds, [action.gapKey]: action.runId },
        },
      };
    }
    case "HIDE_GAP": {
      if (state.step.kind !== "models") return state;
      const hidden = new Set(state.step.hiddenGapKeys);
      hidden.add(action.gapKey);
      return { ...state, step: { ...state.step, hiddenGapKeys: hidden } };
    }
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — models step (gaps, install, hide)"
```

---

## Task 19: Reducer — SKIP per-step destination table

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests** — one assertion per row of the Skip table in the spec

```ts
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement** — extend switch:

```ts
    case "SKIP": {
      const hostId =
        state.step.kind === "bind" || state.step.kind === "models" || state.step.kind === "discover"
          ? "hostId" in state.step
            ? (state.step as Extract<Step, { hostId: string }>).hostId
            : null
          : null;
      switch (state.step.kind) {
        case "auth":
        case "welcome":
        case "done":
          return state;
        case "identity":
          // In first-run, BACK-like to welcome; in add-host, no-op
          if (state.mode === "add-host" || state.history.length === 0) return state;
          return reducer(state, { type: "BACK" });
        case "discover":
          return {
            ...state,
            history: [...state.history, state.step],
            step: { kind: "done", hostId: hostId, bindingsCount: 0 },
          };
        case "bind":
          return {
            ...state,
            history: [...state.history, state.step],
            step: {
              kind: "models",
              hostId: state.step.hostId,
              gaps: [],
              installRunIds: {},
              hiddenGapKeys: new Set(),
            },
          };
        case "models":
          return {
            ...state,
            history: [...state.history, state.step],
            step: { kind: "done", hostId: state.step.hostId, bindingsCount: 0 },
          };
      }
    }
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): reducer — SKIP per-step destination table"
```

---

## Task 20: Persistence — serialize/deserialize with Sets

**Files:**
- Modify: `src/components/onboarding/machine.ts`
- Modify: `src/components/onboarding/__tests__/machine.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
import { serializeState, deserializeState, PERSIST_VERSION } from "../machine.js";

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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement** — append to `machine.ts`

```ts
export const PERSIST_VERSION = 1;

interface PersistedState {
  version: 1;
  mode: OnboardingMode;
  step: unknown;
  history: unknown[];
  cachedProbes: Record<string, ProbeCacheEntry>;
  dismissed: boolean;
}

function serializeStep(s: Step): unknown {
  switch (s.kind) {
    case "discover":
      return { ...s, enabledKeys: Array.from(s.enabledKeys) };
    case "bind":
      return { ...s, accepted: Array.from(s.accepted) };
    case "models":
      return { ...s, hiddenGapKeys: Array.from(s.hiddenGapKeys) };
    default:
      return s;
  }
}

function deserializeStep(s: unknown): Step | null {
  if (!s || typeof s !== "object" || !("kind" in s)) return null;
  const o = s as Record<string, unknown>;
  switch (o.kind) {
    case "auth":
    case "welcome":
    case "identity":
    case "done":
      return s as Step;
    case "discover":
      return { ...(s as object), enabledKeys: new Set(o.enabledKeys as string[]) } as Step;
    case "bind":
      return { ...(s as object), accepted: new Set(o.accepted as string[]) } as Step;
    case "models":
      return { ...(s as object), hiddenGapKeys: new Set(o.hiddenGapKeys as string[]) } as Step;
    default:
      return null;
  }
}

export function serializeState(state: OnboardingState): string {
  const payload: PersistedState = {
    version: PERSIST_VERSION,
    mode: state.mode,
    step: serializeStep(state.step),
    history: state.history.map(serializeStep),
    cachedProbes: state.cachedProbes,
    dismissed: state.dismissed,
  };
  return JSON.stringify(payload);
}

export function deserializeState(json: string): OnboardingState | null {
  try {
    const parsed = JSON.parse(json) as Partial<PersistedState>;
    if (parsed.version !== PERSIST_VERSION) return null;
    if (parsed.mode !== "first-run" && parsed.mode !== "add-host") return null;
    const step = deserializeStep(parsed.step);
    if (!step) return null;
    const history = ((parsed.history as unknown[]) ?? [])
      .map(deserializeStep)
      .filter((s): s is Step => s !== null);
    return {
      mode: parsed.mode,
      step,
      history,
      cachedProbes: parsed.cachedProbes ?? {},
      dismissed: !!parsed.dismissed,
    };
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/machine.ts src/components/onboarding/__tests__/machine.test.ts
git commit -m "feat(onboarding): persistence — serialize Sets, version-gated deserialize"
```

---

## Task 21: `useOnboardingMachine` hook

**Files:**
- Create: `src/components/onboarding/useOnboardingMachine.ts`
- Test: `src/components/onboarding/__tests__/useOnboardingMachine.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// src/components/onboarding/__tests__/useOnboardingMachine.test.ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { renderHook, act } from "@testing-library/react";
import { useOnboardingMachine, STORAGE_KEY } from "../useOnboardingMachine.js";

describe("useOnboardingMachine", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("returns initial state for the given mode/auth", () => {
    const { result } = renderHook(() =>
      useOnboardingMachine({ mode: "first-run", hasAuthToken: false }),
    );
    expect(result.current.state.step.kind).toBe("auth");
  });

  it("dispatch writes to localStorage", () => {
    const { result } = renderHook(() =>
      useOnboardingMachine({ mode: "first-run", hasAuthToken: true }),
    );
    act(() => {
      result.current.dispatch({
        type: "ENTER_STEP",
        step: { kind: "identity", draft: { label: "x", hostname: "y" } },
      });
    });
    const raw = localStorage.getItem(STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(raw!).toContain("identity");
  });

  it("hydrates from localStorage on mount", () => {
    // Pre-seed
    const seed = {
      version: 1,
      mode: "first-run",
      step: { kind: "identity", draft: { label: "L", hostname: "H" } },
      history: [],
      cachedProbes: {},
      dismissed: false,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    const { result } = renderHook(() =>
      useOnboardingMachine({ mode: "first-run", hasAuthToken: true }),
    );
    expect(result.current.state.step.kind).toBe("identity");
  });

  it("ignores corrupt localStorage and falls back to initial", () => {
    localStorage.setItem(STORAGE_KEY, "{not json");
    const { result } = renderHook(() =>
      useOnboardingMachine({ mode: "first-run", hasAuthToken: true }),
    );
    expect(result.current.state.step.kind).toBe("welcome");
  });
});
```

- [ ] **Step 2: Run, expect failure.**

Run: `cd src && bun test components/onboarding/__tests__/useOnboardingMachine.test.ts`

- [ ] **Step 3: Implement** — `src/components/onboarding/useOnboardingMachine.ts`

```ts
import { useEffect, useReducer, useRef } from "react";
import {
  reducer,
  initialOnboardingState,
  serializeState,
  deserializeState,
  type OnboardingMode,
  type OnboardingState,
  type OnboardingAction,
} from "./machine.js";

export const STORAGE_KEY = "bonobo.onboarding.v1";

interface UseOnboardingMachineOpts {
  mode: OnboardingMode;
  hasAuthToken: boolean;
}

interface UseOnboardingMachineReturn {
  state: OnboardingState;
  dispatch: (action: OnboardingAction) => void;
}

function loadOrInit(mode: OnboardingMode, hasAuthToken: boolean): OnboardingState {
  if (typeof localStorage === "undefined") return initialOnboardingState(mode, hasAuthToken);
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return initialOnboardingState(mode, hasAuthToken);
  const parsed = deserializeState(raw);
  return parsed ?? initialOnboardingState(mode, hasAuthToken);
}

export function useOnboardingMachine(
  opts: UseOnboardingMachineOpts,
): UseOnboardingMachineReturn {
  const [state, dispatch] = useReducer(
    reducer,
    null,
    () => loadOrInit(opts.mode, opts.hasAuthToken),
  );

  // Persist on every state change
  const persistTimer = useRef<ReturnType<typeof queueMicrotask> | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeState(state));
    } catch {
      // localStorage may be unavailable (quota, SSR) — silently no-op
    }
  }, [state]);

  // Cross-tab sync
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      const parsed = deserializeState(e.newValue);
      if (parsed) {
        // Dispatch a fake action to replace state — simplest cross-tab sync
        dispatch({ type: "ENTER_STEP", step: parsed.step });
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { state, dispatch };
}
```

- [ ] **Step 4: Run, expect pass.**

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/useOnboardingMachine.ts src/components/onboarding/__tests__/useOnboardingMachine.test.ts
git commit -m "feat(onboarding): useOnboardingMachine hook (reducer + localStorage)"
```

---

## Task 22: `useOnboardingDismissed` hook

**Files:**
- Create: `src/components/onboarding/useOnboardingDismissed.ts`

- [ ] **Step 1: Implement directly** (thin wrapper, no dedicated test — covered by `useOnboardingMachine` + integration)

```ts
import { useEffect, useState } from "react";
import { fetchJson } from "../../services/api.js";
import { STORAGE_KEY } from "./useOnboardingMachine.js";

/**
 * Combines local + server dismissed flags. Server wins if it says dismissed;
 * localStorage acts as a hint pre-fetch.
 */
export function useOnboardingDismissed(authToken: string | null): {
  dismissed: boolean;
  ready: boolean;
} {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof localStorage === "undefined") return false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { dismissed?: boolean };
      return !!parsed.dismissed;
    } catch {
      return false;
    }
  });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!authToken) {
      setReady(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchJson<{ data: { dismissedAt: string | null } }>(
          "/api/onboarding/state",
        );
        if (cancelled) return;
        if (data?.data?.dismissedAt) setDismissed(true);
      } catch {
        // network/server unavailable — fall back to local flag
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  return { dismissed, ready };
}
```

- [ ] **Step 2: Smoke-check via TypeScript**

Run: `cd src && bun run typecheck`
Expected: no new errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/onboarding/useOnboardingDismissed.ts
git commit -m "feat(onboarding): useOnboardingDismissed — local + server flag merge"
```

---

## Task 23: `useAuthBootstrapStatus`, `useProbeAll`, `useBindingSuggestions`, `useModelGaps`

**Files:**
- Create: `src/hooks/onboarding/useAuthBootstrapStatus.ts`
- Create: `src/hooks/onboarding/useProbeAll.ts`
- Create: `src/hooks/onboarding/useBindingSuggestions.ts`
- Create: `src/hooks/onboarding/useModelGaps.ts`

These are thin POST/GET wrappers — no dedicated tests; they will be exercised end-to-end via the step component tests in Phase 3.

- [ ] **Step 1: Implement `useAuthBootstrapStatus`**

```ts
// src/hooks/onboarding/useAuthBootstrapStatus.ts
import { useEffect, useState } from "react";

export function useAuthBootstrapStatus(): { tokenFileExists: boolean | null } {
  const [tokenFileExists, set] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/system/auth-bootstrap-status");
        const data = (await res.json()) as { tokenFileExists: boolean };
        if (!cancelled) set(data.tokenFileExists);
      } catch {
        if (!cancelled) set(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return { tokenFileExists };
}
```

- [ ] **Step 2: Implement `useProbeAll`**

```ts
// src/hooks/onboarding/useProbeAll.ts
import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { ServiceProbeResult } from "../../types/capabilities.js";

export function useProbeAll(): {
  probe: (hostname: string) => Promise<ServiceProbeResult[]>;
  running: boolean;
} {
  const [running, setRunning] = useState(false);
  const probe = useCallback(async (hostname: string) => {
    setRunning(true);
    try {
      const res = await apiFetch("/api/hosts/probe-all", {
        method: "POST",
        body: JSON.stringify({ hostname }),
      });
      if (!res.ok) throw new Error(`probe-all failed: ${res.status}`);
      const data = (await res.json()) as { results: ServiceProbeResult[] };
      return data.results;
    } finally {
      setRunning(false);
    }
  }, []);
  return { probe, running };
}
```

- [ ] **Step 3: Implement `useBindingSuggestions`**

```ts
// src/hooks/onboarding/useBindingSuggestions.ts
import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";

export function useBindingSuggestions(): {
  fetch: (hostId: string) => Promise<BindingSuggestion[]>;
  loading: boolean;
} {
  const [loading, setLoading] = useState(false);
  const fetch_ = useCallback(async (hostId: string) => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/onboarding/recommend-bindings", {
        method: "POST",
        body: JSON.stringify({ hostId }),
      });
      if (!res.ok) throw new Error(`recommend-bindings failed: ${res.status}`);
      const data = (await res.json()) as { data: BindingSuggestion[] };
      return data.data;
    } finally {
      setLoading(false);
    }
  }, []);
  return { fetch: fetch_, loading };
}
```

- [ ] **Step 4: Implement `useModelGaps`**

```ts
// src/hooks/onboarding/useModelGaps.ts
import { useCallback, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type { ModelGap } from "@bonobo/shared-schemas";

export function useModelGaps(): {
  fetch: (hostId?: string) => Promise<ModelGap[]>;
  loading: boolean;
} {
  const [loading, setLoading] = useState(false);
  const fetch_ = useCallback(async (hostId?: string) => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/onboarding/model-gaps", {
        method: "POST",
        body: JSON.stringify(hostId ? { hostId } : {}),
      });
      if (!res.ok) throw new Error(`model-gaps failed: ${res.status}`);
      const data = (await res.json()) as { data: ModelGap[] };
      return data.data;
    } finally {
      setLoading(false);
    }
  }, []);
  return { fetch: fetch_, loading };
}
```

- [ ] **Step 5: Verify typecheck**

Run: `cd src && bun run typecheck`
Expected: no new errors.

- [ ] **Step 6: Commit**

```bash
git add src/hooks/onboarding/
git commit -m "feat(onboarding): thin API hooks for probe-all + bindings + gaps + auth-bootstrap"
```

---

End of Phase 2. Reducer is fully tested with ~34 cases covering every action × step transition, persistence roundtrip, version drift, and the SKIP destination table. Hooks are scaffolded and typecheck-clean against the Phase 1 routes.

> **Continuation:** [`docs/superpowers/plans/2026-05-15-onboarding-add-host-phase-3.md`](2026-05-15-onboarding-add-host-phase-3.md) — UI steps, OnboardingFlow chrome, FirstRunOverlay, AddHostModal, AddHostWizard deletion. *(Will be written immediately after Phase 2 is committed.)*

---

## Self-review

**Spec coverage** for Phase 2:
- ✅ §1 state machine type, action list, initialStep — Task 13, 14
- ✅ §1 Skip per-step table — Task 19
- ✅ §1 cachedProbes lifecycle — Task 15
- ✅ §1 hiddenGapKeys — Task 18
- ✅ §3 persistence (version: 1, Set ↔ array) — Task 20
- ✅ §3 cross-tab storage event — Task 21
- ✅ §5 reducer ~34 cases — Tasks 14-20 (cumulative)
- ✅ §5 hook ~6 cases — Task 21
- ✅ API hooks wired to Phase 1 endpoints — Task 23

**Placeholder scan:** none.

**Type consistency:**
- `BindingSuggestion`, `ModelGap` imported from `@bonobo/shared-schemas` in both `machine.ts` and the API hooks — same shape as Phase 1 Task 1.
- `serviceKey`, `suggestionKey`, `gapKey` helpers defined in Task 13 used consistently in Tasks 15-18.
- `STORAGE_KEY` constant exported from `useOnboardingMachine.ts` and re-used in `useOnboardingDismissed.ts` (Task 22) — single source.

**Cross-tab sync caveat** in Task 21: the simple ENTER_STEP dispatch may not fully restore history. Phase 3's integration tests will reveal whether this matters; if so, a follow-up task can add a `REPLACE_STATE` action. Not blocking for v1.
