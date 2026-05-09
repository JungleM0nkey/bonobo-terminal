import {
  DownloadProgressSchema,
  type DownloadProgress,
} from "@bonobo/shared-schemas";
import { getAuthToken } from "../api.js";

export interface ProgressCallbacks {
  onProgress: (progress: DownloadProgress) => void;
  onVerifying: (progress: DownloadProgress) => void;
  onComplete: (progress: DownloadProgress) => void;
  onError: (error: string, progress?: DownloadProgress) => void;
  /**
   * Fires EXACTLY ONCE when the stream is definitively done, regardless of
   * whether it ended via complete/error/abort/network-failure. Store owners
   * hang their sseCtrls-map cleanup off this hook so the Map entry doesn't
   * leak when a pre-SSE network error short-circuits before any terminal
   * event frame arrives.
   */
  onCleanup?: () => void;
}

const PROGRESS_ENDPOINT = "/api/models/download/:id/progress";

/** Parse a single SSE `data:` payload into a DownloadProgress (best-effort). */
function parseFrame(raw: string): DownloadProgress | null {
  try {
    const json = JSON.parse(raw);
    const parsed = DownloadProgressSchema.safeParse(json);
    if (!parsed.success) {
      console.warn({
        event: "schema-drift",
        endpoint: PROGRESS_ENDPOINT,
        direction: "consume",
        issues: parsed.error.issues.slice(0, 3),
      });
      // Fall through with the raw JSON cast — lets a UI keep updating if a
      // non-critical field drifts — but the warn line flags it.
      return json as DownloadProgress;
    }
    return parsed.data;
  } catch (e) {
    console.debug("[modelPortalApi] malformed SSE:", e);
    return null;
  }
}

/**
 * Opens an SSE stream for a bundle's download progress.
 * Returns an AbortController — call `.abort()` to close the stream.
 * Uses ReadableStream + TextDecoder (no EventSource) to match the pattern
 * established by downloadService.ts.
 */
export function apiStreamProgress(
  bundleId: string,
  callbacks: ProgressCallbacks,
): AbortController {
  const controller = new AbortController();
  const token = getAuthToken();

  // Single-shot guard so the cleanup callback can never fire more than once,
  // even if multiple exit paths race.
  let cleanedUp = false;
  const runCleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    callbacks.onCleanup?.();
  };

  fetch(`/api/models/download/${encodeURIComponent(bundleId)}/progress`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok || !res.body) {
        callbacks.onError(`SSE connection failed: HTTP ${res.status}`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
            continue;
          }
          if (!line.startsWith("data: ")) continue;

          const raw = line.slice(6).trim();
          if (!raw) continue;

          const progress = parseFrame(raw);
          if (!progress) continue;

          const evt = currentEvent || progress.status;

          if (evt === "complete" || progress.status === "complete") {
            callbacks.onComplete(progress);
            controller.abort();
            return;
          }
          if (evt === "error" || progress.status === "error") {
            callbacks.onError(progress.error ?? "Download error", progress);
            controller.abort();
            return;
          }
          if (evt === "verifying" || progress.status === "verifying") {
            callbacks.onVerifying(progress);
          } else {
            callbacks.onProgress(progress);
          }
          currentEvent = "";
        }
      }
    })
    .catch((err: unknown) => {
      // Previously the AbortError short-circuit returned WITHOUT firing any
      // callback, so the store's sseCtrls entry never got cleaned up if the
      // fetch was aborted before any SSE frame arrived. Now we always run
      // onCleanup via the finally handler regardless of the catch path.
      if (err instanceof Error && err.name === "AbortError") return;
      callbacks.onError(err instanceof Error ? err.message : "Stream error");
    })
    .finally(() => {
      // Always fire onCleanup exactly once. Covers every exit path:
      //   - complete frame received
      //   - error frame received
      //   - manual abort via cancelDownload
      //   - pre-SSE network failure (fetch rejected)
      //   - mid-stream connection reset (done: true without terminal event)
      //   - non-OK HTTP response
      runCleanup();
    });

  return controller;
}
