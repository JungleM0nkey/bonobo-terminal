export type BreakerState = "closed" | "open" | "half-open";

export interface Breaker {
  state(hostId: string, providerId: string): BreakerState;
  retryAt(hostId: string, providerId: string): Date | null;
  recordSuccess(hostId: string, providerId: string): void;
  recordFailure(hostId: string, providerId: string): void;
}

interface Entry {
  /** Timestamps of failures within the rolling 60s window. */
  failures: number[];
  /** Timestamp the breaker opened (null while closed/half-open). */
  openedAt: number | null;
}

const FAILURE_THRESHOLD = 5;
const FAILURE_WINDOW_MS = 60_000;
const OPEN_DURATION_MS = 30_000;

export interface BreakerOptions {
  now?: () => number;
}

export function createBreaker(opts: BreakerOptions = {}): Breaker {
  const now = opts.now ?? (() => Date.now());
  const entries = new Map<string, Entry>();

  function key(hostId: string, providerId: string): string {
    return `${hostId} ${providerId}`;
  }

  function getEntry(k: string): Entry {
    let e = entries.get(k);
    if (!e) {
      e = { failures: [], openedAt: null };
      entries.set(k, e);
    }
    return e;
  }

  function prune(entry: Entry, t: number): void {
    const cutoff = t - FAILURE_WINDOW_MS;
    while (entry.failures.length > 0 && entry.failures[0]! < cutoff) {
      entry.failures.shift();
    }
  }

  function computeState(entry: Entry, t: number): BreakerState {
    if (entry.openedAt === null) return "closed";
    if (t - entry.openedAt >= OPEN_DURATION_MS) return "half-open";
    return "open";
  }

  return {
    state(hostId, providerId) {
      const e = getEntry(key(hostId, providerId));
      prune(e, now());
      return computeState(e, now());
    },
    retryAt(hostId, providerId) {
      const e = entries.get(key(hostId, providerId));
      if (!e || e.openedAt === null) return null;
      return new Date(e.openedAt + OPEN_DURATION_MS);
    },
    recordSuccess(hostId, providerId) {
      const e = getEntry(key(hostId, providerId));
      e.failures.length = 0;
      e.openedAt = null;
    },
    recordFailure(hostId, providerId) {
      const t = now();
      const e = getEntry(key(hostId, providerId));
      const stateBefore = computeState(e, t);
      if (stateBefore === "half-open") {
        e.openedAt = t;
        return;
      }
      e.failures.push(t);
      prune(e, t);
      if (e.failures.length >= FAILURE_THRESHOLD) {
        e.openedAt = t;
      }
    },
  };
}
