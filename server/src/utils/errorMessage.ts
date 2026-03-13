/**
 * Safely extract an error message from an unknown caught value.
 * Replaces the `err instanceof Error ? err.message : String(err)` pattern.
 */
export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
