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

export function loadOrInit(mode: OnboardingMode, hasAuthToken: boolean): OnboardingState {
  if (typeof localStorage === "undefined") return initialOnboardingState(mode, hasAuthToken);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialOnboardingState(mode, hasAuthToken);
    const parsed = deserializeState(raw);
    return parsed ?? initialOnboardingState(mode, hasAuthToken);
  } catch {
    return initialOnboardingState(mode, hasAuthToken);
  }
}

export function useOnboardingMachine(
  opts: UseOnboardingMachineOpts,
): UseOnboardingMachineReturn {
  const [state, dispatch] = useReducer(
    reducer,
    null,
    () => loadOrInit(opts.mode, opts.hasAuthToken),
  );

  // Suppress unused-var lint — persistTimer reserved for future debounce use
  const _persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  void _persistTimer;

  // Persist on every state change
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
        // Dispatch ENTER_STEP to replace active step — simplest cross-tab sync
        dispatch({ type: "ENTER_STEP", step: parsed.step });
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { state, dispatch };
}
