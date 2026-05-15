// src/components/memory-graph/metaFormat.ts
// Pure formatters for the context-tree row metadata. Kept dependency-free so
// they can be unit-tested with bun:test.

/** Auto-scale a wall-clock duration into a compact human-readable string.
 *  Examples: 8 → "8ms", 350 → "350ms", 1234 → "1.2s", 12_345 → "12s",
 *  65_000 → "1m 5s", 3_725_000 → "62m". */
export function formatDuration(ms: number | undefined | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${m}m`;
}

/** Relative time bucket. Examples: "now", "5m ago", "2h ago", "3d ago",
 *  or the date string for items >7d old. */
export function formatRelative(ts: number | undefined | null, now: number = Date.now()): string {
  if (ts == null || !Number.isFinite(ts)) return "";
  const delta = now - ts;
  if (delta < 0) return "now";
  if (delta < 60_000) return "now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  if (delta < 7 * 86_400_000) return `${Math.floor(delta / 86_400_000)}d ago`;
  return new Date(ts).toLocaleDateString();
}

/** Full local timestamp for tooltips. */
export function formatAbsolute(ts: number | undefined | null): string {
  if (ts == null || !Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleString();
}

/** Token counts in compact form. 845 → "845", 1234 → "1.2k", 1_500_000 → "1.5M". */
export function formatTokens(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return `${Math.round(n)}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Tokens-per-second with appropriate precision. One decimal under 100,
 *  integer above. */
export function formatTokensPerSec(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "";
  if (n < 100) return `${n.toFixed(1)} t/s`;
  return `${Math.round(n)} t/s`;
}
