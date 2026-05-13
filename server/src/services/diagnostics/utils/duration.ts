// Parse human-readable durations ("5m", "24h", "500ms") into milliseconds.
// Returns null for anything that doesn't match `<number><unit>`.

const UNITS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function parseDuration(input: string): number | null {
  const m = input.match(/^(\d+)(ms|s|m|h|d)$/);
  if (!m) return null;
  return Number(m[1]) * UNITS[m[2]];
}
