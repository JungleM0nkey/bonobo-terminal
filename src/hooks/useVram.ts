import { useEffect, useState } from "react";
import { apiFetch } from "../services/api";
import { VRAM_POLL_MS } from "../config/timing";

export interface ResourceStats {
  usedMB: number;
  totalMB: number;
  ramUsedMB: number | null;
  ramTotalMB: number | null;
  modelVramMB: number | null;
  modelRamMB: number | null;
}

// --- Singleton poller ---
// All mounted useVram() instances share one setInterval.
// Starts on first subscriber, stops when the last one unmounts.

type Subscriber = (s: ResourceStats) => void;

const subscribers = new Set<Subscriber>();
let intervalId: ReturnType<typeof setInterval> | null = null;
let lastStats: ResourceStats | null = null;

function poll() {
  apiFetch("/api/system/vram")
    .then((r) => (r.ok ? r.json() : null))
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

/** Poll GPU VRAM + system RAM usage (singleton — shared across all consumers). */
export function useVram(): ResourceStats | null {
  const [stats, setStats] = useState<ResourceStats | null>(lastStats);
  useEffect(() => subscribe(setStats), []);
  return stats;
}
