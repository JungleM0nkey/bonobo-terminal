/**
 * Subscribes to /api/projects/:id/files/watch (SSE) and invokes `onPulse`
 * on every debounced filesystem change. Reconnects with exponential backoff
 * on disconnect. EventSource isn't used because it can't carry the
 * Authorization header — we read the raw SSE stream via fetch + the
 * canonical `readSSE` helper, mirroring useKnowledgeMapStream.
 */

import { useEffect, useRef } from "react";
import { getAuthToken } from "../../services/api";
import { readSSE } from "../../services/sse/readSSE.js";

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export function useProjectFilesWatcher(
  projectId: string | null | undefined,
  onPulse: () => void,
): void {
  // Keep a stable ref so reconnects don't restart when the callback identity changes.
  const onPulseRef = useRef(onPulse);
  onPulseRef.current = onPulse;

  useEffect(() => {
    if (!projectId) return;

    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = RECONNECT_BASE_MS;

    async function connect(): Promise<void> {
      if (cancelled) return;
      controller = new AbortController();

      try {
        const token = getAuthToken();
        const res = await fetch(`/api/projects/${projectId}/files/watch`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        backoffMs = RECONNECT_BASE_MS;

        await readSSE(
          res,
          (eventName) => {
            // We don't need the data payload — `pulse` is the entire signal.
            if (cancelled) return;
            if (eventName === "pulse") onPulseRef.current();
          },
          { signal: controller.signal },
        );
      } catch (err) {
        if (cancelled) return;
        if ((err as { name?: string }).name === "AbortError") return;
        // fall through to reconnect
      }

      if (cancelled) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, backoffMs);
      backoffMs = Math.min(backoffMs * 2, RECONNECT_MAX_MS);
    }

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      controller?.abort();
    };
  }, [projectId]);
}
