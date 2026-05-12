/**
 * withTimeout — race a promise against a timeout that is ALWAYS cleared.
 *
 * The naive pattern `Promise.race([call, new Promise((_, reject) => setTimeout(reject, ms))])`
 * leaks the setTimeout handle when `call` wins — the timer keeps the event
 * loop alive until it fires, then rejects into the void. Under heavy MCP
 * traffic this accumulates dozens of dangling timers per server.
 *
 * This helper captures the timer id and clears it in a finally regardless
 * of which side won, so successful calls leave nothing behind in the queue.
 *
 * @param promise the operation to race against the timeout
 * @param ms milliseconds before the timeout rejects
 * @param label human-readable label used in the timeout error message
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms / 1000}s`)),
      ms,
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
