import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { resolve } from "node:path";

export interface OnboardingState {
  dismissedAt: string | null;
}

export interface OnboardingStore {
  read(): OnboardingState;
  dismiss(value: boolean): void;
}

export function createOnboardingStore(path: string): OnboardingStore {
  function readUnsafe(): OnboardingState {
    if (!existsSync(path)) return { dismissedAt: null };
    try {
      const raw = readFileSync(path, "utf-8");
      const parsed = JSON.parse(raw) as Partial<OnboardingState>;
      return {
        dismissedAt:
          typeof parsed.dismissedAt === "string" ? parsed.dismissedAt : null,
      };
    } catch {
      return { dismissedAt: null };
    }
  }

  function write(state: OnboardingState): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(state, null, 2), "utf-8");
  }

  return {
    read: readUnsafe,
    dismiss(value: boolean) {
      write({
        dismissedAt: value ? new Date().toISOString() : null,
      });
    },
  };
}

const DEFAULT_PATH = resolve(
  import.meta.dir,
  "../../../data/onboarding-state.json",
);

export const defaultOnboardingStore = createOnboardingStore(DEFAULT_PATH);

/**
 * Test-only: override the store instance used by `getOnboardingStore()`.
 * Pass `null` to restore the default singleton.
 */
let _testStore: OnboardingStore | null = null;

export function _setOnboardingStoreForTesting(store: OnboardingStore | null): void {
  _testStore = store;
}

/** Returns the active store — test override if set, otherwise the default singleton. */
export function getOnboardingStore(): OnboardingStore {
  return _testStore ?? defaultOnboardingStore;
}
