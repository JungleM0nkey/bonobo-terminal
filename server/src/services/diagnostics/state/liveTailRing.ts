// In-RAM ring of the most-recent DiagnosticEvents. Powers the Diagnostics tab
// Live sub-tab's initial backfill (the SSE stream then carries new events).
//
// `upsert` is for dedup updates: when the dedup window collapses repeats of
// an existing event, the ring's row is rewritten in place rather than
// growing the buffer with N near-duplicates.

import type { DiagnosticEvent } from "../../../types/diagnostics.js";
import { CircularBuffer } from "../utils/circularBuffer.js";

export interface LiveTailRing {
  push(event: DiagnosticEvent): void;
  upsert(event: DiagnosticEvent): void;
  backfill(): DiagnosticEvent[];
  size(): number;
}

export function createLiveTailRing(capacity: number): LiveTailRing {
  const buf = new CircularBuffer<DiagnosticEvent>(capacity);

  function rebuild(events: DiagnosticEvent[]): void {
    buf.clear();
    for (const e of events) buf.push(e);
  }

  return {
    push(event) { buf.push(event); },
    upsert(event) {
      const all = buf.toArray();
      const idx = all.findIndex((e) => e.id === event.id);
      if (idx === -1) {
        buf.push(event);
      } else {
        all[idx] = event;
        rebuild(all);
      }
    },
    backfill() { return buf.toArray(); },
    size() { return buf.size; },
  };
}
