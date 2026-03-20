import { useEffect, useRef } from "react";
import { apiFetch } from "../services/api";
import { HEALTH_POLL_MS } from "../config/timing";
import { useAppStore } from "../stores/appStore";

/** Poll melmbox service health every 30s. */
export function useMelmboxStatus(): void {
  const setMelmboxOnline = useAppStore((s) => s.setMelmboxOnline);
  const authToken = useAppStore((s) => s.authToken);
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
