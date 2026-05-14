/**
 * streamMetrics.ts
 *
 * Tiny pure tracker for the per-round stream metrics required by Phase E1
 * (2026-05-13 chat-stream-reliability roadmap). Lives in its own file for
 * the same reason as `stallWatchdog.ts` — Bun's process-global mock.module()
 * registry shadows `streamReader.ts` in shared test runs, so the helper
 * needs an independent path tests can import safely.
 *
 * Tracker captures:
 *   - lastChunkMs: timestamp of the most recent chunk
 *   - streamByteCount: cumulative bytes read from upstream body
 *   - sseEventCount: cumulative parsed SSE `data:` events
 *   - gapsMs: top-5 longest inter-chunk gaps (descending)
 *
 * Bounded memory: gapsMs is capped to GAPS_LIMIT entries via insertion sort.
 */

const GAPS_LIMIT = 5;

export interface StreamMetricsSnapshot {
  lastChunkMs: number | null;
  streamByteCount: number;
  sseEventCount: number;
  gapsMs: number[];
}

export class StreamMetricsTracker {
  private lastChunkMs: number | null = null;
  private streamByteCount = 0;
  private sseEventCount = 0;
  private readonly gapsMs: number[] = [];

  /** Record a chunk arrival. `byteLength` may be 0 (decoder flush). */
  recordChunk(byteLength: number, now: number = Date.now()): void {
    if (this.lastChunkMs !== null) {
      const gap = now - this.lastChunkMs;
      this.recordGap(gap);
    }
    this.lastChunkMs = now;
    this.streamByteCount += byteLength;
  }

  /** Record N parsed SSE events. */
  recordSseEvents(count: number): void {
    this.sseEventCount += count;
  }

  snapshot(): StreamMetricsSnapshot {
    return {
      lastChunkMs: this.lastChunkMs,
      streamByteCount: this.streamByteCount,
      sseEventCount: this.sseEventCount,
      gapsMs: [...this.gapsMs],
    };
  }

  private recordGap(ms: number): void {
    if (this.gapsMs.length < GAPS_LIMIT) {
      this.gapsMs.push(ms);
      this.gapsMs.sort((a, b) => b - a);
      return;
    }
    const minIdx = this.gapsMs.length - 1; // last after sort = smallest
    if (ms > this.gapsMs[minIdx]) {
      this.gapsMs[minIdx] = ms;
      this.gapsMs.sort((a, b) => b - a);
    }
  }
}
