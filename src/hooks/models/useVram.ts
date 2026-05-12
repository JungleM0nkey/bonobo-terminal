import { useEffect, useState } from "react";
import { fetchJsonValidated } from "../../services/api";
import { VRAM_POLL_MS } from "../../config/timing";
import { ResourceStatsSchema } from "@bonobo/shared-schemas";

export type { ResourceStats } from "@bonobo/ui";
import type { ResourceStats } from "@bonobo/ui";

// --- Singleton poller ---
// All mounted useVram() instances share one setInterval.
// Starts on first subscriber, stops when the last one unmounts.

type Subscriber = (s: ResourceStats) => void;

const subscribers = new Set<Subscriber>();
let intervalId: ReturnType<typeof setInterval> | null = null;
let lastStats: ResourceStats | null = null;

function poll() {
  fetchJsonValidated("/api/system/vram", ResourceStatsSchema)
    .then((data) => {
      if (data?.usedMB != null && data?.totalMB != null) {
        lastStats = {
          usedMB: data.usedMB,
          totalMB: data.totalMB,
          ramUsedMB: data.ramUsedMB ?? null,
          ramTotalMB: data.ramTotalMB ?? null,
          modelVramMB: data.modelVramMB ?? null,
          modelRamMB: data.modelRamMB ?? null,
        };
        subscribers.forEach((cb) => cb(lastStats!));
      }
    })
    .catch(() => {});
}

function subscribe(cb: Subscriber): () => void {
  if (lastStats) cb(lastStats);
  subscribers.add(cb);
  if (subscribers.size === 1) {
    poll();
    intervalId = setInterval(poll, VRAM_POLL_MS);
  }
  return () => {
    subscribers.delete(cb);
    if (subscribers.size === 0 && intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
}

// HMR cleanup: when Vite replaces this module after a save, the OLD module's
// `intervalId` would otherwise keep firing fetches forever (closure pins
// subscribers/lastStats, so memory grows linearly with saves and the request
// rate compounds — the leak that surfaces as "buttons stop working after a
// while" mid-session). Without this dispose, a 30-save session can leave
// ~30 orphan intervals all polling /api/system/vram at 5s each.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    subscribers.clear();
    lastStats = null;
  });
}

/** Poll GPU VRAM + system RAM usage (singleton — shared across all consumers). */
export function useVram(): ResourceStats | null {
  const [stats, setStats] = useState<ResourceStats | null>(lastStats);
  useEffect(() => subscribe(setStats), []);
  return stats;
}
