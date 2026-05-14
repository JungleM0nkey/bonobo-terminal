/**
 * streamMetrics.test.ts — Phase E1 helper coverage.
 *
 * The tracker is deliberately pure (clock injected via `recordChunk(_, now)`)
 * so the suite stays deterministic and well under the per-file budget.
 */

import { describe, expect, test } from "bun:test";
import { StreamMetricsTracker } from "../../../../services/chat/transport/streamMetrics.js";

describe("StreamMetricsTracker", () => {
  test("starts empty", () => {
    const t = new StreamMetricsTracker();
    expect(t.snapshot()).toEqual({
      lastChunkMs: null,
      streamByteCount: 0,
      sseEventCount: 0,
      gapsMs: [],
    });
  });

  test("records cumulative bytes and last chunk timestamp", () => {
    const t = new StreamMetricsTracker();
    t.recordChunk(10, 1_000);
    t.recordChunk(20, 1_500);
    const s = t.snapshot();
    expect(s.lastChunkMs).toBe(1_500);
    expect(s.streamByteCount).toBe(30);
  });

  test("tracks inter-chunk gaps and keeps top-5 longest descending", () => {
    const t = new StreamMetricsTracker();
    // First chunk: no prior, no gap.
    t.recordChunk(1, 0);
    // Gaps of 10, 30, 5, 50, 1, 100 → top-5 descending: 100,50,30,10,5
    let now = 0;
    for (const gap of [10, 30, 5, 50, 1, 100]) {
      now += gap;
      t.recordChunk(1, now);
    }
    expect(t.snapshot().gapsMs).toEqual([100, 50, 30, 10, 5]);
  });

  test("recordSseEvents accumulates", () => {
    const t = new StreamMetricsTracker();
    t.recordSseEvents(2);
    t.recordSseEvents(3);
    expect(t.snapshot().sseEventCount).toBe(5);
  });

  test("snapshot gapsMs is a copy (mutations don't leak)", () => {
    const t = new StreamMetricsTracker();
    t.recordChunk(1, 0);
    t.recordChunk(1, 100);
    const s = t.snapshot();
    s.gapsMs.push(9999);
    expect(t.snapshot().gapsMs).toEqual([100]);
  });
});
