/**
 * Typed argument extraction helpers for tool implementations.
 * Replaces inline `String(args.x ?? "")` patterns with a consistent API.
 */

/** Extract a string argument, defaulting to empty string. */
export function str(args: Record<string, unknown>, key: string, fallback = ""): string {
  const v = args[key];
  if (typeof v === "string") return v;
  if (v != null) return String(v);
  return fallback;
}

/** Extract a numeric argument with fallback. Returns fallback if NaN. */
export function num(args: Record<string, unknown>, key: string, fallback: number): number {
  const v = Number(args[key]);
  return Number.isNaN(v) ? fallback : v;
}

/** Extract a boolean argument with fallback. */
export function bool(args: Record<string, unknown>, key: string, fallback = false): boolean {
  const v = args[key];
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

/** Extract an optional string argument. Returns undefined if not present. */
export function optStr(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  if (typeof v === "string" && v.length > 0) return v;
  if (v != null) return String(v);
  return undefined;
}
