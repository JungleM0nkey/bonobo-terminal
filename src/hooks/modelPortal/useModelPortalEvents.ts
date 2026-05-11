import { useEffect } from "react";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";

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
          await consumeStream(res.body, {
            onMatched: () => { void loadInstalled(); },
            onBatchComplete: (n) => {
              showToast(
                `Matched ${n} model${n === 1 ? "" : "s"} to HuggingFace`,
              );
              void loadInstalled();
            },
          });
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

interface StreamCallbacks {
  onMatched: () => void;
  onBatchComplete: (promoted: number) => void;
}

async function consumeStream(
  body: ReadableStream<Uint8Array>,
  cb: StreamCallbacks,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });

    // SSE frames end on a blank line. Split on \n and dispatch each
    // event-block as we go.
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (line.startsWith("event: ")) {
        currentEvent = line.slice(7).trim();
        continue;
      }
      if (line.startsWith("data: ")) {
        const data = line.slice(6);
        if (currentEvent === "orphan.matched") {
          cb.onMatched();
        } else if (currentEvent === "orphan.batch-complete") {
          try {
            const parsed = JSON.parse(data) as { promoted?: number };
            if (typeof parsed.promoted === "number" && parsed.promoted > 0) {
              cb.onBatchComplete(parsed.promoted);
            }
          } catch { /* malformed payload — ignore */ }
        }
        // heartbeat / unknown events: silently consumed
        continue;
      }
      if (line.trim() === "") {
        // End of frame — reset current event for the next one.
        currentEvent = "";
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
