// Coalescing window for repeated events with the same fingerprint. Returns
// "insert" the first time a fingerprint is seen (or after the window
// expires) and "update" for repeats inside the window. The emitter uses the
// result to decide whether to write a new `events` row or bump `repeat_count`
// + `last_ts` on the existing row.

export type ObserveResult =
  | { action: "insert"; firstTs: number; count: 1 }
  | { action: "update"; firstTs: number; lastTs: number; count: number };

interface Entry {
  firstTs: number;
  lastTs: number;
  count: number;
}

export interface DedupWindow {
  observe(fingerprint: string, ts: number): ObserveResult;
  sweep(now: number): void;
  size(): number;
}

export function createDedupWindow(opts: { windowMs: number }): DedupWindow {
  const map = new Map<string, Entry>();
  const { windowMs } = opts;

  return {
    observe(fp, ts) {
      const existing = map.get(fp);
      if (!existing || ts - existing.lastTs > windowMs) {
        map.set(fp, { firstTs: ts, lastTs: ts, count: 1 });
        return { action: "insert", firstTs: ts, count: 1 };
      }
      existing.lastTs = ts;
      existing.count += 1;
      return { action: "update", firstTs: existing.firstTs, lastTs: ts, count: existing.count };
    },
    sweep(now) {
      for (const [fp, e] of map) {
        if (now - e.lastTs > windowMs) map.delete(fp);
      }
    },
    size: () => map.size,
  };
}
