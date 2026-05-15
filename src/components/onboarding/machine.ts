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
