/**
 * EasyDL transport — chunked-HTTP download via the `easydl` package.
 *
 * Extracted verbatim from the legacy DownloadManager._startInstance().
 * All EasyDL-specific setup lives here; the coordinator stays transport-agnostic.
 *
 * The `factory` parameter is the DI seam for tests. Production callers omit it
 * and a real `new EasyDl(...)` is constructed.
 */

import EasyDl from "easydl";
import { LIMITS } from "../../../config/limits.js";

// ---------------------------------------------------------------------------
// Public contracts
// ---------------------------------------------------------------------------

export interface TransportProgress {
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
}

export interface TransportCallbacks {
  onMetadata: (meta: { totalBytes: number; savedFilePath: string }) => void;
  onProgress: (p: TransportProgress) => void;
  onComplete: () => void;
  onError: (err: Error) => void;
  onSizeLimitExceeded: (sizeBytes: number, limitBytes: number) => void;
}

export interface TransportHandle {
  /** Cancel and tear down. Idempotent. */
  cancel(): void;
  /** Optional pause hook. Transports that don't support pausing may omit. */
  pause?(): void;
  /** Optional resume hook. Transports that don't support resuming may omit. */
  resume?(): void;
}

export interface EasyDLTransportOptions {
  url: string;
  destPath: string;
  extraHeaders?: Record<string, string>;
  /** Override the size limit. Defaults to LIMITS.maxDownloadSizeBytes. */
  maxBytes?: number;
  /** DI hook for tests — defaults to constructing a real EasyDl. */
  factory?: (url: string, destPath: string, opts: unknown) => EasyDLLike;
}

export interface EasyDLLike {
  on(event: string, cb: (...args: any[]) => void): this;
  start(): void;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export function startEasyDL(
  opts: EasyDLTransportOptions,
  callbacks: TransportCallbacks,
): TransportHandle {
  const { url, destPath, extraHeaders, maxBytes } = opts;
  const limit = maxBytes ?? LIMITS.maxDownloadSizeBytes;

  const easydlOpts: Record<string, unknown> = {
    connections: 5,
    existBehavior: "new_file",
    maxRetry: 3,
    retryDelay: 1000,
    retryBackoff: 1000,
    reportInterval: 500,
  };

  if (extraHeaders && Object.keys(extraHeaders).length > 0) {
    easydlOpts.httpOptions = { headers: extraHeaders };
  }

  const factory: (url: string, destPath: string, opts: unknown) => EasyDLLike =
    opts.factory ??
    ((u, d, o) => new EasyDl(u, d, o as ConstructorParameters<typeof EasyDl>[2]) as unknown as EasyDLLike);
  const dl: EasyDLLike = factory(url, destPath, easydlOpts);

  let cancelled = false;

  function cancel() {
    if (cancelled) return;
    cancelled = true;
    try {
      dl.destroy();
    } catch {
      // best effort
    }
  }

  dl.on("metadata", (meta: { size: number; savedFilePath?: string }) => {
    if (cancelled) return;

    if (meta.size > limit) {
      // Size limit exceeded — tear down and report
      cancel();
      callbacks.onSizeLimitExceeded(meta.size, limit);
      return;
    }

    callbacks.onMetadata({
      totalBytes: meta.size,
      savedFilePath: meta.savedFilePath ?? destPath,
    });
  });

  dl.on("progress", (report: { total: { bytes?: number; speed?: number; percentage?: number } }) => {
    if (cancelled) return;
    const downloaded = report.total.bytes ?? 0;
    const speed = report.total.speed ?? 0;
    const rawPercent = report.total.percentage ?? 0;
    // EasyDL percentage is 0-100; round to 0.01 precision
    const percent = Math.round(rawPercent * 100) / 100;

    callbacks.onProgress({ downloaded, total: 0, speed, percent });
  });

  dl.on("end", () => {
    if (cancelled) return;
    callbacks.onComplete();
  });

  dl.on("error", (err: Error) => {
    if (cancelled) return;
    callbacks.onError(err);
  });

  // start() returns the EasyDl instance; errors delivered via "error" event
  dl.start();

  return { cancel };
}
