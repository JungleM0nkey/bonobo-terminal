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
    case "SKIP": {
      switch (state.step.kind) {
        case "auth":
        case "welcome":
        case "done":
          return state;
        case "identity":
          // In first-run with history, BACK-like to welcome; in add-host or no history, no-op
          if (state.mode === "add-host" || state.history.length === 0) return state;
          return reducer(state, { type: "BACK" });
        case "discover":
          return {
            ...state,
            history: [...state.history, state.step],
            step: { kind: "done", hostId: null, bindingsCount: 0 },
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
    default:
      return state;
  }
}
