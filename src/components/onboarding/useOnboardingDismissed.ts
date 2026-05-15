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
