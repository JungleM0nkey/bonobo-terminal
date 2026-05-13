/**
 * Resource limit clamping for run_code requests.
 *
 * `memory_mb` is fixed at 256 — the cgroup memory cap. The runtime caller
 * passes it via `buildSystemdRunPrefix(memory_mb)`. Timeouts and output
 * sizes are clamped to defensive ceilings.
 */

export interface ClampedLimits {
  timeout_s: number;
  max_output: number;
  memory_mb: number;
}

export function clampLimits(opts: {
  timeout_s?: number;
  max_output?: number;
}): ClampedLimits {
  const timeout_s = Math.max(1, Math.min(300, opts.timeout_s ?? 60));
  const max_output = Math.max(1000, Math.min(100_000, opts.max_output ?? 20_000));
  return { timeout_s, max_output, memory_mb: 256 };
}
