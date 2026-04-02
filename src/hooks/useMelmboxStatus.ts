import { useEffect, useRef } from "react";
import { apiFetch } from "../services/api";
import { HEALTH_POLL_MS } from "../config/timing";
import { useUIStore } from "../stores/uiStore.js";
import { useSettingsStore } from "../stores/settingsStore.js";

/** Poll melmbox service health every 30s. */
export function useMelmboxStatus(): void {
  const setMelmboxOnline = useUIStore((s) => s.setMelmboxOnline);
  const authToken = useSettingsStore((s) => s.authToken);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!authToken) return;

    const check = () => {
      apiFetch("/api/system/services")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setMelmboxOnline(data.embedding || data.summarizer);
        })
        .catch(() => setMelmboxOnline(false));
    };

    check();
    intervalRef.current = setInterval(check, HEALTH_POLL_MS);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [authToken, setMelmboxOnline]);
}
