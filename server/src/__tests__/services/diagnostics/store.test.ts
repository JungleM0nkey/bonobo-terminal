import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema } from "../../../services/diagnostics/store.js";

function freshDb(): Database {
  const db = new Database(":memory:");
  applySchema(db);
  return db;
}

describe("store.applySchema", () => {
  it("creates the events table with all columns", () => {
    const db = freshDb();
    const cols = db.query("PRAGMA table_info(events)").all() as Array<{ name: string }>;
    const names = cols.map((c) => c.name).sort();
    expect(names).toEqual(
      [
        "attrs_json", "conversation_id", "duration_ms", "fingerprint",
        "id", "kind", "last_ts", "level", "parent_span_id",
        "repeat_count", "schema_version", "source", "span_id", "trace_id", "ts",
      ].sort(),
    );
  });

  it("creates the event_fingerprints, diagnostics_config, and pending_export tables", () => {
    const db = freshDb();
    const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>).map((t) => t.name);
    expect(tables).toContain("event_fingerprints");
    expect(tables).toContain("diagnostics_config");
    expect(tables).toContain("pending_export");
  });

  it("is idempotent — running twice does not throw", () => {
    const db = freshDb();
    expect(() => applySchema(db)).not.toThrow();
  });

  it("seeds the singleton config row with spec defaults", () => {
    const db = freshDb();
    const row = db.query("SELECT * FROM diagnostics_config WHERE id = 1").get() as Record<string, unknown>;
    expect(row.diagnostics_level).toBe("info");
    expect(row.retention_days).toBe(7);
    expect(row.retention_max_rows).toBe(100000);
    expect(row.otlp_exporter_enabled).toBe(0);
  });
});
