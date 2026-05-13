// Per-source token-bucket rate limiter. Used to throttle frontend `/v1/ingest`
// batches so a misbehaving tab can't flood the event log. Each source ID
// (typically the frontend session ID) gets its own bucket; `burst` controls
// how many events are allowed in a tight cluster before refill matters.

interface Bucket {
  tokens: number;
  refilledAt: number;
}

export interface RateLimiter {
  allow(sourceId: string, now: number): boolean;
  resetAll(): void;
}

export function createRateLimiter(opts: { ratePerSec: number; burst: number }): RateLimiter {
  const map = new Map<string, Bucket>();
  const { ratePerSec, burst } = opts;

  function refill(b: Bucket, now: number): void {
    const elapsedSec = (now - b.refilledAt) / 1000;
    if (elapsedSec <= 0) return;
    b.tokens = Math.min(burst, b.tokens + elapsedSec * ratePerSec);
    b.refilledAt = now;
  }

  return {
    allow(sourceId, now) {
      let b = map.get(sourceId);
      if (!b) {
        b = { tokens: burst, refilledAt: now };
        map.set(sourceId, b);
      }
      refill(b, now);
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return true;
      }
      return false;
    },
    resetAll() { map.clear(); },
  };
}
