import { useEffect } from "react";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { readSSE } from "../../services/sse/readSSE.js";

/**
 * Long-lived subscription to `/api/models/events` — the global model-portal
 * SSE channel. Currently consumes orphan-matcher promotions:
 *
 *   - `orphan.matched`        per-row promotion → invalidate installed list
 *   - `orphan.batch-complete` per-pass summary  → toast the user
 *
 * Mounted at `AppLayout` rather than `ModelsPage` because matcher passes
 * fire on boot — the user is typically in the chat tab when promotions
 * happen, and the toast should reach them regardless of which tab is
 * active.
 *
 * Reconnects with simple exponential backoff if the stream drops.
 * Heartbeat events (every 25s server-side) are silently consumed.
 */
export function useModelPortalEvents(): void {
  const authToken = useSettingsStore((s) => s.authToken);
  const showToast = useUIStore((s) => s.showToast);
  const loadInstalled = useModelsStore((s) => s.loadInstalled);

  useEffect(() => {
    if (!authToken) return;
    const controller = new AbortController();
    let cancelled = false;
    let backoffMs = 1000;

    async function run() {
      while (!cancelled) {
        try {
          const res = await fetch("/api/models/events", {
            headers: { Authorization: `Bearer ${authToken}` },
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            // Permission failure or backend down — wait and retry.
            await sleep(backoffMs);
            backoffMs = Math.min(backoffMs * 2, 30_000);
            continue;
          }
          backoffMs = 1000; // healthy connection — reset
          await readSSE(
            res,
            (eventName, data) => {
              if (eventName === "orphan.matched") {
                void loadInstalled();
              } else if (eventName === "orphan.batch-complete") {
                try {
                  const parsed = JSON.parse(data) as { promoted?: number };
                  if (typeof parsed.promoted === "number" && parsed.promoted > 0) {
                    showToast(
                      `Matched ${parsed.promoted} model${parsed.promoted === 1 ? "" : "s"} to HuggingFace`,
                    );
                    void loadInstalled();
                  }
                } catch { /* malformed payload — ignore */ }
              }
              // heartbeat / unknown events: silently consumed
            },
            { signal: controller.signal },
          );
        } catch (err) {
          if (cancelled || (err as { name?: string })?.name === "AbortError") return;
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, 30_000);
        }
      }
    }

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authToken, loadInstalled, showToast]);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
