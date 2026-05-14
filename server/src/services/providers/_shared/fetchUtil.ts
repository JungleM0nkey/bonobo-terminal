import { getProxyForUrl } from "../../../config/proxyConfig.js";
import type { ServiceHandle } from "../types.js";

export class ProviderRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly path: string,
    public readonly body: string,
  ) {
    super(`HTTP ${status} on ${path}: ${body.slice(0, 200)}`);
    this.name = "ProviderRequestError";
  }
}

export interface ProviderFetchOptions {
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /** Extra headers merged AFTER handle.getHeaders() (so callers can override). */
  extraHeaders?: Record<string, string>;
}

const DEFAULT_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json",
};

/**
 * Make a JSON request against a ServiceHandle. Resolves to parsed JSON on
 * success (2xx); throws ProviderRequestError on non-2xx; throws Error on
 * network/timeout/abort failure.
 *
 * Headers are merged in priority order:
 *   1. DEFAULT_HEADERS (Content-Type, Accept)
 *   2. handle.getHeaders() — auth, resolved at call time
 *   3. init.headers — per-call overrides
 *   4. options.extraHeaders — final override (used by provider clients)
 */
export async function providerFetch<T = unknown>(
  handle: ServiceHandle,
  path: string,
  init: RequestInit,
  options: ProviderFetchOptions,
): Promise<T> {
  const url = `${handle.baseUrl}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  // Combine internal timeout signal with any caller-provided signal.
  const signals: AbortSignal[] = [controller.signal];
  if (init.signal) signals.push(init.signal as AbortSignal);
  const signal = signals.length === 1 ? signals[0]! : AbortSignal.any(signals);

  const headers: Record<string, string> = {
    ...DEFAULT_HEADERS,
    ...handle.getHeaders(),
    ...(init.headers as Record<string, string> | undefined),
    ...options.extraHeaders,
  };

  const proxy = getProxyForUrl(url);

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      signal,
      headers,
      ...(proxy ? { proxy } : {}),
    } as RequestInit);
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new Error(`Provider request timeout after ${options.timeoutMs}ms: ${path}`);
    }
    throw new Error(`Provider request failed: ${path}: ${(err as Error).message}`);
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ProviderRequestError(res.status, path, body);
  }

  return (await res.json()) as T;
}
