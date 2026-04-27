/**
 * Fetch-stream transport — single-stream HTTP download via Bun's fetch().
 *
 * Mirrors the shape of transport/easydl.ts so the coordinator can drive both
 * uniformly. Selected when callers prefer simple streaming over EasyDL's
 * chunked-multipart approach (small files, simple URLs, no resume needed).
 *
 * Pause / resume are not supported in v1 — pause() and resume() throw
 * NotImplementedError. cancel() works and aborts the in-flight fetch via
 * AbortController. The partial file is removed on cancel or error.
 *
 * The `factory` parameter is the DI seam for tests; production callers omit
 * it and the default factory uses real fetch() with proxy + auth headers
 * resolved from the project's auth chain and proxy config.
 */

import { rmSync } from "node:fs";
import { LIMITS } from "../../../config/limits.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";
import { resolveHeaders } from "../auth/authChain.js";
import { ProgressThrottler } from "../progressThrottler.js";
import type { TransportCallbacks, TransportHandle } from "./easydl.js";

// ---------------------------------------------------------------------------
// Public contracts
// ---------------------------------------------------------------------------

/** Default progress reporting interval, matches EasyDL's reportInterval. */
const DEFAULT_PROGRESS_INTERVAL_MS = 500;

export interface FetchStreamTransportOptions {
  url: string;
  destPath: string;
  /** Optional content-length hint when caller already knows the size. */
  expectedBytes?: number;
  /** Override the size limit. Defaults to LIMITS.maxDownloadSizeBytes. */
  maxBytes?: number;
  /** Extra HTTP headers (merged on top of auth-chain headers). */
  extraHeaders?: Record<string, string>;
  /** Progress reporting interval in ms. Defaults to 500. */
  progressIntervalMs?: number;
  /**
   * DI hook for tests — defaults to a real fetch() with proxy + auth headers.
   * Receives the resolved url, an AbortSignal, and the merged headers map.
   */
  factory?: FetchStreamFactory;
}

/**
 * Test seam: returns a Response (or a Promise of one). Production default
 * uses real fetch() with proxy + auth-chain headers applied.
 */
export type FetchStreamFactory = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response> | Response;

export class NotImplementedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotImplementedError";
  }
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/**
 * Start a fetch-based streaming download.
 *
 * Lifecycle:
 *   1. Resolve auth + proxy, issue fetch().
 *   2. On first response, fire onMetadata({ totalBytes, savedFilePath }).
 *   3. Stream chunks into Bun.file(destPath).writer(). Fire throttled
 *      onProgress. If running total would exceed maxBytes, abort and fire
 *      onSizeLimitExceeded.
 *   4. On stream end, finalize the writer and fire onComplete.
 *   5. On any error, fire onError; partial file is removed.
 *
 * The returned handle's cancel() is idempotent. pause() / resume() throw
 * NotImplementedError in v1.
 */
export function createFetchStreamTransport(
  options: FetchStreamTransportOptions,
  callbacks: TransportCallbacks,
): TransportHandle {
  const { url, destPath } = options;
  const limit = options.maxBytes ?? LIMITS.maxDownloadSizeBytes;
  const interval = options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const factory = options.factory ?? defaultFactory;

  const controller = new AbortController();
  const throttler = new ProgressThrottler(interval);
  let cancelled = false;
  let finished = false;
  let metadataFired = false;
  let removedPartial = false;

  function removePartial(): void {
    if (removedPartial) return;
    removedPartial = true;
    try {
      rmSync(destPath, { force: true });
    } catch {
      // best effort
    }
  }

  function cancel(): void {
    if (cancelled || finished) return;
    cancelled = true;
    try {
      controller.abort();
    } catch {
      // best effort
    }
    removePartial();
  }

  function pause(): void {
    throw new NotImplementedError("fetch-stream transport does not support pause in v1");
  }

  function resume(): void {
    throw new NotImplementedError("fetch-stream transport does not support resume in v1");
  }

  // Headers: auth chain + caller overrides. Only built for the default
  // factory; test factories receive a clean slate to avoid surprise headers.
  const mergedHeaders = options.factory
    ? options.extraHeaders ?? {}
    : resolveHeaders(url, options.extraHeaders);

  // Kick off async work. Errors are reported via onError.
  void runStream();

  return {
    cancel,
    pause,
    resume,
  };

  async function runStream(): Promise<void> {
    let writer: ReturnType<ReturnType<typeof Bun.file>["writer"]> | null = null;
    try {
      const response = await factory(url, {
        signal: controller.signal,
        headers: mergedHeaders,
      });
      if (cancelled) return;

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
      }

      const contentLengthHeader = response.headers.get("content-length");
      const parsedLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;
      const totalBytes = Number.isFinite(parsedLength) && parsedLength > 0
        ? parsedLength
        : (options.expectedBytes ?? 0);

      if (totalBytes > 0 && totalBytes > limit) {
        cancelled = true;
        try { controller.abort(); } catch {}
        callbacks.onSizeLimitExceeded(totalBytes, limit);
        return;
      }

      callbacks.onMetadata({ totalBytes, savedFilePath: destPath });
      metadataFired = true;

      const body = response.body;
      if (!body) {
        throw new Error("Empty response body");
      }

      writer = Bun.file(destPath).writer();
      let downloaded = 0;
      let firstProgress = true;

      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        if (cancelled) return;

        const projectedSize = downloaded + chunk.byteLength;
        if (projectedSize > limit) {
          // Reject before writing the over-limit chunk
          cancelled = true;
          try { controller.abort(); } catch {}
          try { writer.end(); } catch {}
          writer = null;
          removePartial();
          callbacks.onSizeLimitExceeded(projectedSize, limit);
          return;
        }

        writer.write(chunk);
        downloaded = projectedSize;

        // Always fire the first progress so subscribers see something
        // promptly; otherwise respect the throttle window.
        if (firstProgress || throttler.shouldReport()) {
          firstProgress = false;
          const percent = totalBytes > 0
            ? Math.round((downloaded / totalBytes) * 10000) / 100
            : 0;
          callbacks.onProgress({
            downloaded,
            total: totalBytes,
            speed: 0,
            percent,
          });
        }
      }

      if (cancelled) return;

      await writer.end();
      writer = null;
      finished = true;
      callbacks.onComplete();
    } catch (err) {
      if (writer) {
        try { writer.end(); } catch {}
      }

      if (cancelled) {
        // Cancellation already cleaned up; suppress fetch-abort errors.
        return;
      }

      removePartial();

      const error = err instanceof Error ? err : new Error(String(err));
      // AbortError that wasn't a cancel still maps to a clean error report;
      // partial file is already removed.
      if (!metadataFired) {
        // Surface the fetch failure as-is.
      }
      callbacks.onError(error);
    }
  }
}

// ---------------------------------------------------------------------------
// Default factory
// ---------------------------------------------------------------------------

const defaultFactory: FetchStreamFactory = (url, init) => {
  const proxy = getProxyForUrl(url, "web");
  const requestInit: RequestInit & { proxy?: string } = {
    method: "GET",
    redirect: "follow",
    signal: init.signal,
    headers: init.headers,
  };
  if (proxy) {
    requestInit.proxy = proxy;
  }
  return fetch(url, requestInit as RequestInit);
};
