// In-RAM fingerprint counter, periodically flushed to the
// `event_fingerprints` SQLite table (lifecycle owns the 30s timer).
// Reads from `event_fingerprints` power the Errors sub-tab's "this happened
// N times" rollup. Writes are UPSERTed so a flush merges with the prior
// total instead of overwriting it.

import type { Database } from "bun:sqlite";
import type { EventFingerprint, EventLevel } from "../../../types/diagnostics.js";

interface ObserveInput {
  fingerprint: string;
  kind: string;
  level: EventLevel;
  sampleEventId: string;
}

export interface FingerprintIndex {
  observe(input: ObserveInput, ts: number): void;
  snapshot(): EventFingerprint[];
  flush(db: Database): void;
  clear(): void;
}

export function createFingerprintIndex(): FingerprintIndex {
  const map = new Map<string, EventFingerprint>();

  return {
    observe(input, ts) {
      const existing = map.get(input.fingerprint);
      if (existing) {
        existing.lastSeenTs = ts;
        existing.count += 1;
      } else {
        map.set(input.fingerprint, {
          fingerprint: input.fingerprint,
          kind: input.kind,
          firstSeenTs: ts,
          lastSeenTs: ts,
          count: 1,
          sampleEventId: input.sampleEventId,
          level: input.level,
        });
      }
    },
    snapshot() {
      return Array.from(map.values());
    },
    flush(db) {
      const stmt = db.prepare(`
        INSERT INTO event_fingerprints (fingerprint, kind, first_seen_ts, last_seen_ts, count, sample_event_id, level)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(fingerprint) DO UPDATE SET
          last_seen_ts = MAX(last_seen_ts, excluded.last_seen_ts),
          count = count + excluded.count
      `);
      for (const fp of map.values()) {
        stmt.run(fp.fingerprint, fp.kind, fp.firstSeenTs, fp.lastSeenTs, fp.count, fp.sampleEventId, fp.level);
      }
      map.clear();
    },
    clear() { map.clear(); },
  };
}
