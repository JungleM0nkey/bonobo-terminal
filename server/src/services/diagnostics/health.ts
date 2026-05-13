// Composes the HealthSnapshot served by `GET /api/diagnostics/v1/health`.
// Combines live counters from the emitter (`dropped`,
// `droppedBackpressure`, exporter status) with SQLite-side queries
// (`eventsLast60s`, `sqliteSizeBytes`).

import type { Database } from "bun:sqlite";
import type { HealthSnapshot } from "../../types/diagnostics.js";
import { countEventsSince, getDbSizeBytes } from "./store.js";

export interface SnapshotHealthInput {
  db: Database;
  now: number;
  dropped: number;
  droppedBackpressure: number;
  exporterStatus: HealthSnapshot["exporterStatus"];
  pendingExportDepth: number;
  schemaVersion: number;
}

export function snapshotHealth(i: SnapshotHealthInput): HealthSnapshot {
  return {
    eventsLast60s: countEventsSince(i.db, i.now - 60_000),
    dropped: i.dropped,
    droppedBackpressure: i.droppedBackpressure,
    sqliteSizeBytes: getDbSizeBytes(i.db),
    exporterStatus: i.exporterStatus,
    pendingExportDepth: i.pendingExportDepth,
    schemaVersion: i.schemaVersion,
  };
}
