import { registerTool } from "../../services/tools/toolExecutor.js";
import { downloadCoordinator } from "../../services/downloadCoordinator/index.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { LIMITS } from "../../config/limits.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";

const PROGRESS_THROTTLE_MS = 2000;
const DOWNLOAD_TIMEOUT_MS = 300_000; // 5 minutes

/**
 * Compose multiple AbortSignals into one — any constituent aborting trips
 * the result. Prefers AbortSignal.any when available (Node 20+/Bun) which
 * cleans up its source listeners on garbage collection.
 *
 * The fallback path attaches `addEventListener("abort", ...)` to each parent
 * signal. Those listeners survive until either (a) the parent signal aborts
 * or (b) the parent signal is garbage-collected. Long-lived parent signals
 * (e.g. per-request `context.signal` reused across many downloads) would
 * leak one listener per call, so we return a `cleanup()` callback the caller
 * MUST invoke from a `finally` block. `cleanup()` is a no-op on the fast
 * paths (zero/one signal, AbortSignal.any) and idempotent everywhere.
 */
export function composeSignals(
  ...signals: Array<AbortSignal | undefined>
): { signal: AbortSignal; cleanup: () => void } {
  const real = signals.filter((s): s is AbortSignal => Boolean(s));
  if (real.length === 0) {
    return { signal: new AbortController().signal, cleanup: () => {} };
  }
  if (real.length === 1) {
    return { signal: real[0], cleanup: () => {} };
  }
  const anyFn = (AbortSignal as unknown as { any?: (sigs: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === "function") {
    return { signal: anyFn(real), cleanup: () => {} };
  }
  // Manual fallback. Track every listener so we can detach it on cleanup.
  const ctl = new AbortController();
  type Attached = { signal: AbortSignal; listener: () => void };
  const attached: Attached[] = [];
  let cleaned = false;

  function cleanup(): void {
    if (cleaned) return;
    cleaned = true;
    for (const { signal, listener } of attached) {
      try {
        signal.removeEventListener("abort", listener);
      } catch {
        // best effort
      }
    }
    attached.length = 0;
  }

  for (const s of real) {
    if (s.aborted) {
      ctl.abort(s.reason ?? new Error("composed parent signal aborted"));
      cleanup();
      return { signal: ctl.signal, cleanup };
    }
    const listener = (): void => {
      ctl.abort(s.reason ?? new Error("composed parent signal aborted"));
      cleanup();
    };
    attached.push({ signal: s, listener });
    s.addEventListener("abort", listener, { once: true });
  }
  return { signal: ctl.signal, cleanup };
}

registerTool("download_file", async (args, context) => {
  const url = String(args.url ?? "");
  const filename = args.filename ? String(args.filename) : undefined;

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  // Pre-flight size check via HEAD request
  try {
    const dlProxy = getProxyForUrl(url, "web");
    const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000), ...(dlProxy ? { proxy: dlProxy } : {}) } as RequestInit);
    const contentLength = parseInt(head.headers.get("content-length") ?? "0", 10);
    if (contentLength > LIMITS.maxDownloadSizeBytes) {
      const sizeGb = (contentLength / 1024 / 1024 / 1024).toFixed(1);
      const limitGb = (LIMITS.maxDownloadSizeBytes / 1024 / 1024 / 1024).toFixed(1);
      return `Error: File size ${sizeGb} GB exceeds ${limitGb} GB limit. Use exec_command with wget/curl for larger files.`;
    }
  } catch {
    // HEAD failed or timed out — proceed and let the streaming check catch it
  }

  let entryId: string | null = null;
  let progressHandler: ((id: string) => void) | null = null;
  const timeoutCtl = new AbortController();
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let signalCleanup: (() => void) | null = null;

  try {
    context.onProgress?.("Starting download...");
    const entry = await downloadCoordinator.startDownload(url, filename);
    entryId = entry.id;

    // Stream progress updates to the chat via onProgress (throttled)
    let lastReportAt = 0;
    progressHandler = (id: string) => {
      if (id !== entry.id) return;
      const current = downloadCoordinator.getDownload(entry.id);
      if (!current) return;
      const now = Date.now();
      if (now - lastReportAt < PROGRESS_THROTTLE_MS) return;
      lastReportAt = now;
      if (current.status === "downloading" && current.total > 0) {
        const pct = current.percent.toFixed(0);
        const sizeMB = (current.total / 1024 / 1024).toFixed(1);
        context.onProgress?.(`Downloading ${pct}% of ${sizeMB} MB`);
      }
    };
    downloadCoordinator.on("update", progressHandler);

    // Initial progress hint when the size is already known
    const startState = downloadCoordinator.getDownload(entry.id);
    if (startState?.total) {
      context.onProgress?.(`Downloading 0% of ${(startState.total / 1024 / 1024).toFixed(1)} MB`);
    }

    // Compose the caller's signal with a 5-minute timeout.
    timeoutHandle = setTimeout(() => timeoutCtl.abort(), DOWNLOAD_TIMEOUT_MS);
    const { signal: composedSignal, cleanup } = composeSignals(
      context.signal,
      timeoutCtl.signal,
    );
    signalCleanup = cleanup;

    const completed = await downloadCoordinator.waitForCompletion(entry.id, {
      signal: composedSignal,
    });

    const sizeMB = completed.total > 0
      ? ` (${(completed.total / 1024 / 1024).toFixed(1)} MB)`
      : "";
    return `Downloaded: ${completed.filename}${sizeMB}\nDestination: ${completed.destPath}`;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      // Distinguish the 5-minute timeout from a caller-driven abort.
      if (timeoutCtl.signal.aborted && !context.signal?.aborted) {
        return "Error: Download timed out after 5 minutes";
      }
      return "Error: Download cancelled";
    }
    const raw = getErrorMessage(err);
    if (!entryId) {
      // Failure before the download was even queued (validation, concurrency cap, ...).
      return `Error: Failed to start download — ${raw}`;
    }
    // Coordinator wraps the underlying failure message in `Download <id> failed: <msg>`;
    // strip the prefix so users see a clean reason.
    if (raw.toLowerCase().includes("was cancelled")) {
      return "Error: Download cancelled";
    }
    const stripped = raw.replace(/^Download [^:]+ failed: /i, "");
    return `Error: Download failed — ${stripped || raw}`;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (progressHandler) {
      downloadCoordinator.removeListener("update", progressHandler);
    }
    if (signalCleanup) {
      signalCleanup();
    }
  }
});
