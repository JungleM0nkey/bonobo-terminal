import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema } from "../../../../services/diagnostics/store.js";
import { createFingerprintIndex } from "../../../../services/diagnostics/state/fingerprintIndex.js";

function freshDb(): Database {
  const db = new Database(":memory:");
  applySchema(db);
  return db;
}

describe("fingerprintIndex", () => {
  it("records first-seen and last-seen on observe", () => {
    const idx = createFingerprintIndex();
    idx.observe({ fingerprint: "fp1", kind: "llama.crash", level: "error", sampleEventId: "e1" }, 1000);
    idx.observe({ fingerprint: "fp1", kind: "llama.crash", level: "error", sampleEventId: "e2" }, 1200);
    const snap = idx.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].count).toBe(2);
    expect(snap[0].firstSeenTs).toBe(1000);
    expect(snap[0].lastSeenTs).toBe(1200);
    expect(snap[0].sampleEventId).toBe("e1");
  });

  it("flush writes rollups to event_fingerprints", () => {
    const db = freshDb();
    const idx = createFingerprintIndex();
    idx.observe({ fingerprint: "fp1", kind: "llama.crash", level: "error", sampleEventId: "e1" }, 1000);
    idx.observe({ fingerprint: "fp2", kind: "process.uncaught", level: "error", sampleEventId: "e9" }, 1100);
    idx.flush(db);
    const rows = db.query("SELECT fingerprint, count FROM event_fingerprints ORDER BY fingerprint").all() as Array<{ fingerprint: string; count: number }>;
    expect(rows).toHaveLength(2);
    expect(rows[0].fingerprint).toBe("fp1");
  });

  it("flush merges with existing rows (UPSERT)", () => {
    const db = freshDb();
    const idx = createFingerprintIndex();
    idx.observe({ fingerprint: "fp1", kind: "llama.crash", level: "error", sampleEventId: "e1" }, 1000);
    idx.flush(db);
    idx.observe({ fingerprint: "fp1", kind: "llama.crash", level: "error", sampleEventId: "e2" }, 2000);
    idx.flush(db);
    const row = db.query("SELECT count, first_seen_ts, last_seen_ts FROM event_fingerprints WHERE fingerprint='fp1'").get() as { count: number; first_seen_ts: number; last_seen_ts: number };
    expect(row.count).toBe(2);
    expect(row.first_seen_ts).toBe(1000);
    expect(row.last_seen_ts).toBe(2000);
  });
});
