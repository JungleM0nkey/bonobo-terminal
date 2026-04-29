export interface RetryPolicy {
  maxAttempts: number;
  initialDelayMs: number;
  backoffMultiplier: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  policy: RetryPolicy
): Promise<T> {
  const { maxAttempts, initialDelayMs, backoffMultiplier, signal, sleep: customSleep } = policy;

  if (signal?.aborted) {
    throw new DOMException("The operation was aborted", "AbortError");
  }

  const defaultSleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  const sleep = customSleep ?? defaultSleep;

  let lastError: Error | undefined;
  let delayMs = initialDelayMs;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts - 1) {
        await sleep(delayMs);
        if (signal?.aborted) {
          throw new DOMException("The operation was aborted", "AbortError");
        }
        delayMs *= backoffMultiplier;
      }
    }
  }

  throw lastError;
}
