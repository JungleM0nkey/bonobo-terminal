/**
 * Poll the DownloadCoordinator's persist-adapter health surfaced through
 * `/api/system/services`. The backend keeps a sticky `lastPersistError`
 * snapshot (disk-full, permission denied, …) that operators would otherwise
 * only learn about via grep on server logs. This hook closes that loop so
 * the Downloads panel can render a visible badge within one poll cycle.
 *
 * Polling cadence reuses `HEALTH_POLL_MS` (the same 30s window the legacy
 * host-status pollers use; today `useHostHealth` covers that via SSE while
 * this hook keeps polling for the persist-error snapshot). Persist failures
 * are expected at ≤1/hour, so
 * polling is more than sufficient — no SSE / WS extension needed. See F1
 * in `2026-05-11-downloadCoordinator-followups.md`.
 *
 * Self-contained: returns state directly instead of pushing into a Zustand
 * store. Only `DownloadsView` consumes it today; if more surfaces want it
 * we can promote to a shared slice.
 */

import { useEffect, useRef, useState } from "react";
import { fetchJsonValidated } from "../../services/api";
import { HEALTH_POLL_MS } from "../../config/timing";
import { useSettingsStore } from "../../stores/settingsStore.js";
import {
  ServiceHealthSchema,
  type PersistErrorSnapshot,
} from "@bonobo/shared-schemas";

/**
 * How long a captured persist failure should keep the badge visible. After
 * this window with no fresh failure (count not advancing), the snapshot is
 * treated as stale and the badge auto-clears even though the backend keeps
 * the sticky snapshot for diagnostics. Tuned for the expected ≤1/hour
 * failure rate — long enough that two close failures collapse into one
 * visible window, short enough that a one-off transient clears on its own.
 */
export const PERSIST_ERROR_STALENESS_MS = 10 * 60 * 1000;

export interface DownloadsHealth {
  lastPersistError: PersistErrorSnapshot | null;
  /** True when `lastPersistError` is non-null and within the staleness window. */
  isActive: boolean;
}

export function useDownloadsHealth(): DownloadsHealth {
  const authToken = useSettingsStore((s) => s.authToken);
  const [snapshot, setSnapshot] = useState<PersistErrorSnapshot | null>(null);
  // Re-render once on staleness expiry so the badge auto-clears between polls.
  const [, setNow] = useState(Date.now());
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stalenessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!authToken) {
      setSnapshot(null);
      return;
    }

    const check = (): void => {
      fetchJsonValidated("/api/system/services", ServiceHealthSchema)
        .then((data) => {
          setSnapshot(data?.downloads?.lastPersistError ?? null);
        })
        .catch(() => {
          // Network blip — keep the last snapshot so a flaky poll doesn't
          // hide an actively-failing persist adapter.
        });
    };

    check();
    intervalRef.current = setInterval(check, HEALTH_POLL_MS);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [authToken]);

  // Schedule a tick exactly when the badge should disappear so consumers
  // re-evaluate without waiting for the next poll cycle.
  useEffect(() => {
    if (stalenessTimerRef.current) {
      clearTimeout(stalenessTimerRef.current);
      stalenessTimerRef.current = null;
    }
    if (!snapshot) return;
    const expiresIn = snapshot.at + PERSIST_ERROR_STALENESS_MS - Date.now();
    if (expiresIn <= 0) return;
    stalenessTimerRef.current = setTimeout(() => setNow(Date.now()), expiresIn);
    return () => {
      if (stalenessTimerRef.current) clearTimeout(stalenessTimerRef.current);
    };
  }, [snapshot]);

  const isActive =
    snapshot !== null && Date.now() - snapshot.at < PERSIST_ERROR_STALENESS_MS;

  return { lastPersistError: snapshot, isActive };
}
