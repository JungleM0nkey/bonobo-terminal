/**
 * HttpError — carries an HTTP status alongside a message so routes can
 * propagate the right response code without resorting to tagged Error objects
 * with a runtime-attached `.status` field.
 *
 * Use `httpErrorStatus(err)` in route catch blocks; it handles both new
 * HttpError instances and legacy `Error & { status?: number }` shapes so the
 * migration from tagged errors to HttpError can proceed incrementally.
 */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}

export function httpErrorStatus(err: unknown, fallback = 500): number {
  if (err instanceof HttpError) return err.status;
  // Legacy compat: handle plain Error with a .status property (e.g. tagged
  // errors from services that haven't migrated to HttpError yet, and the
  // pre-existing HFAuthError whose `status` is a readonly field).
  if (
    err instanceof Error &&
    typeof (err as Error & { status?: unknown }).status === "number"
  ) {
    return (err as Error & { status: number }).status;
  }
  return fallback;
}
