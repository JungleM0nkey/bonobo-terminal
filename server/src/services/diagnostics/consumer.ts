// Consumer barrel — readers (route handlers serving `/v1/events|fingerprints|
// in-flight|health`, the LLM `query_diagnostics` tool, the bug-report bundle)
// import everything from here.

import { getDb, getState } from "./index.js";
import { queryEvents, type QueryFilter, type QueryResult } from "./store.js";
import type { HealthSnapshot } from "../../types/diagnostics.js";
import { snapshotHealth } from "./health.js";

export function query(f: QueryFilter): QueryResult {
  return queryEvents(getDb(), f);
}

export function liveTail() {
  return getState().liveTailRing.backfill();
}

export function inFlight(now: number = Date.now()) {
  return getState().inFlightRegistry.snapshot(now);
}

export function fingerprints(limit = 50) {
  return getDb().prepare(
    `SELECT * FROM event_fingerprints ORDER BY last_seen_ts DESC LIMIT ?`,
  ).all(limit);
}

export function health(opts: {
  dropped: number;
  droppedBackpressure: number;
  exporterStatus: HealthSnapshot["exporterStatus"];
  pendingExportDepth: number;
}): HealthSnapshot {
  return snapshotHealth({
    db: getDb(),
    now: Date.now(),
    schemaVersion: 1,
    ...opts,
  });
}
