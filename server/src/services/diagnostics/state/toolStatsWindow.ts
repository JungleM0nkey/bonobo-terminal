// Rolling per-tool latency stats. Each tool gets a CircularBuffer of the
// most-recent N durations; p50/p95 are computed on demand from a sorted copy.
// The window cap bounds memory regardless of how many tools or calls have
// been recorded.

import { CircularBuffer } from "../utils/circularBuffer.js";

export interface ToolStats {
  n: number;
  avg: number;
  p50: number;
  p95: number;
}

export interface ToolStatsWindow {
  record(tool: string, durationMs: number): void;
  stats(tool: string): ToolStats | null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export function createToolStatsWindow(opts: { windowSize: number }): ToolStatsWindow {
  const buckets = new Map<string, CircularBuffer<number>>();

  return {
    record(tool, durationMs) {
      let buf = buckets.get(tool);
      if (!buf) {
        buf = new CircularBuffer<number>(opts.windowSize);
        buckets.set(tool, buf);
      }
      buf.push(durationMs);
    },
    stats(tool) {
      const buf = buckets.get(tool);
      if (!buf || buf.size === 0) return null;
      const values: number[] = buf.toArray();
      const sorted = [...values].sort((a, b) => a - b);
      const sum = values.reduce((s, v) => s + v, 0);
      return {
        n: values.length,
        avg: sum / values.length,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
      };
    },
  };
}
