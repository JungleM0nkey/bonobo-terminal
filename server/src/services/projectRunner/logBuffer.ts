export interface LogEntry { ts: number; stream: "stdout" | "stderr"; line: string }
export type LogEvent =
  | { type: "log"; entry: LogEntry }
  | { type: "drop"; count: number };
export type LogSubscriber = (e: LogEvent) => void;

export interface LogBufferOpts {
  maxBytes?: number;          // default 5 MB
  subscriberQueue?: number;   // default 256
  maxLineBytes?: number;      // default 256 KB
}

export interface LogBuffer {
  append: (entry: LogEntry) => void;
  tail: () => LogEntry[];
  subscribe: (cb: LogSubscriber) => () => void;
  /**
   * Drain queued events to subscriber callbacks. Callers (e.g. the SSE route)
   * should call this after each `append` for live delivery. Separating the
   * paths lets a slow subscriber accumulate drops in its bounded queue rather
   * than block or be observed as "slow" by the producer.
   */
  flushSubscribers: () => void;
}

interface QueuedSub {
  cb: LogSubscriber;
  queue: LogEvent[];
  drops: number;
}

export function createLogBuffer(opts: LogBufferOpts = {}): LogBuffer {
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const queueCap = opts.subscriberQueue ?? 256;
  const lineCap = opts.maxLineBytes ?? 256 * 1024;

  const ring: LogEntry[] = [];
  let totalBytes = 0;
  const subs: QueuedSub[] = [];

  function evict() {
    while (totalBytes > maxBytes && ring.length > 0) {
      const head = ring.shift()!;
      totalBytes -= head.line.length;
    }
  }

  function drain() {
    // Snapshot subscribers so a callback that unsubscribes itself (or another
    // subscriber) during this flush cannot shift the live array and cause us
    // to skip the next subscriber. New subscribers added mid-flush are
    // intentionally deferred to the next drain().
    const snapshot = subs.slice();
    for (const s of snapshot) {
      while (s.queue.length > 0) {
        const ev = s.queue.shift()!;
        try { s.cb(ev); } catch { /* swallow */ }
      }
      if (s.drops > 0) {
        // Reset INSIDE the try so a throwing callback doesn't permanently
        // lose the drop count — it'll be retried on the next flush.
        try {
          s.cb({ type: "drop", count: s.drops });
          s.drops = 0;
        } catch { /* swallow — retry on next flush */ }
      }
    }
  }

  return {
    append(entry) {
      const line = entry.line.length > lineCap
        ? entry.line.slice(0, lineCap) + "[truncated]"
        : entry.line;
      const stored: LogEntry = { ...entry, line };
      ring.push(stored);
      totalBytes += stored.line.length;
      evict();
      for (const s of subs) {
        if (s.queue.length >= queueCap) {
          s.drops += 1;
        } else {
          s.queue.push({ type: "log", entry: stored });
        }
      }
      // No automatic drain — callers invoke flushSubscribers() for delivery.
    },
    tail() { return ring.slice(); },
    subscribe(cb) {
      const s: QueuedSub = { cb, queue: [], drops: 0 };
      subs.push(s);
      return () => {
        const i = subs.indexOf(s);
        if (i >= 0) subs.splice(i, 1);
      };
    },
    flushSubscribers: drain,
  };
}
