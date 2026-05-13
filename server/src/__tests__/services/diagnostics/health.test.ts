import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema, insertEvent } from "../../../services/diagnostics/store.js";
import { snapshotHealth } from "../../../services/diagnostics/health.js";

describe("health", () => {
  it("counts events in the last 60s", () => {
    const db = new Database(":memory:");
    applySchema(db);
    const now = 1715501230000;
    insertEvent(db, { id: "old", ts: now - 90_000, kind: "tool.call", level: "info", source: "backend", attrs: {}, schemaVersion: 1 });
    insertEvent(db, { id: "new", ts: now - 30_000, kind: "tool.call", level: "info", source: "backend", attrs: {}, schemaVersion: 1 });
    const h = snapshotHealth({ db, now, dropped: 3, droppedBackpressure: 1, exporterStatus: "disabled", pendingExportDepth: 0, schemaVersion: 1 });
    expect(h.eventsLast60s).toBe(1);
    expect(h.dropped).toBe(3);
    expect(h.exporterStatus).toBe("disabled");
  });
});
