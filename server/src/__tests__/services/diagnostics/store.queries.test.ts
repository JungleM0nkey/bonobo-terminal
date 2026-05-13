import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import {
  applySchema, insertEvent, queryEvents, runRetentionSweep, getDbSizeBytes,
} from "../../../services/diagnostics/store.js";
import type { DiagnosticEvent } from "../../../types/diagnostics.js";

function fresh(): Database {
  const db = new Database(":memory:");
  applySchema(db);
  return db;
}

function mk(id: string, ts: number, level: DiagnosticEvent["level"] = "info"): DiagnosticEvent {
  return { id, ts, kind: "tool.call", level, source: "backend", attrs: { name: "x" }, schemaVersion: 1 };
}

describe("store queries", () => {
  it("insertEvent persists and queryEvents reads back", () => {
    const db = fresh();
    insertEvent(db, mk("a", 1000));
    insertEvent(db, mk("b", 2000));
    const out = queryEvents(db, { since: 0, limit: 50 });
    expect(out.events.map((e) => e.id)).toEqual(["b", "a"]); // ts DESC
  });

  it("filters by kind and level", () => {
    const db = fresh();
    insertEvent(db, mk("a", 1000, "info"));
    insertEvent(db, mk("b", 2000, "error"));
    expect(queryEvents(db, { level: "error", limit: 50 }).events.map(e => e.id)).toEqual(["b"]);
  });

  it("retention sweep deletes rows older than retentionDays", async () => {
    const db = fresh();
    insertEvent(db, mk("old", 1000));
    insertEvent(db, mk("fresh", Date.now()));
    await runRetentionSweep(db, { now: Date.now(), retentionDays: 7, retentionMaxRows: 1000000, batchSize: 100, batchGapMs: 0 });
    const rows = db.query("SELECT id FROM events").all() as Array<{ id: string }>;
    expect(rows.map(r => r.id)).toEqual(["fresh"]);
  });

  it("retention sweep enforces max rows (FIFO)", async () => {
    const db = fresh();
    for (let i = 0; i < 10; i++) insertEvent(db, mk(`e${i}`, 1000 + i));
    await runRetentionSweep(db, { now: 99999, retentionDays: 365, retentionMaxRows: 5, batchSize: 100, batchGapMs: 0 });
    const rows = db.query("SELECT id FROM events ORDER BY ts ASC").all() as Array<{ id: string }>;
    expect(rows).toHaveLength(5);
    expect(rows[0].id).toBe("e5");
  });

  it("getDbSizeBytes returns a positive number", () => {
    const db = fresh();
    insertEvent(db, mk("a", 1000));
    expect(getDbSizeBytes(db)).toBeGreaterThan(0);
  });
});
