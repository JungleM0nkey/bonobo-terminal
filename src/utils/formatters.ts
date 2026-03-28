/**
 * Shared formatting utility functions.
 *
 * Consolidates duplicated helpers that were previously defined inline
 * across multiple component files.
 */

/**
 * Format a byte count into a human-readable string using binary (1024-based) units.
 *
 * Examples: 0 → "0 B", 1536 → "2 KB", 5242880 → "5.0 MB", 2147483648 → "2.0 GB"
 */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

/**
 * Format a date as a short localized string with time: "Mar 27, 02:15 PM".
 *
 * Accepts an ISO date string or epoch-millisecond number.
 */
export function formatDate(input: string | number): string {
  return new Date(input).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Format a date as a short localized string without time: "Mar 27".
 *
 * Accepts an ISO date string or epoch-millisecond number.
 */
export function formatDateShort(input: string | number): string {
  return new Date(input).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/**
 * Extract the last path segment (file or directory name) from a slash-delimited path.
 */
export function basename(path: string): string {
  return path.split("/").pop() ?? path;
}
