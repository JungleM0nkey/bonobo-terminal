import { registerTool } from "../../services/tools/toolExecutor.js";
import { downloadManager } from "../../services/downloadManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { LIMITS } from "../../config/limits.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";

const PROGRESS_THROTTLE_MS = 2000;
const DOWNLOAD_TIMEOUT_MS = 300_000; // 5 minutes

/**
 * Compose multiple AbortSignals into one — any constituent aborting trips
 * the result. Prefers AbortSignal.any when available (Node 20+/Bun) which
 * cleans up its source listeners on garbage collection.
 */
function composeSignals(...signals: Array<AbortSignal | undefined>): AbortSignal {
  const real = signals.filter((s): s is AbortSignal => Boolean(s));
  if (real.length === 0) return new AbortController().signal;
  if (real.length === 1) return real[0];
  const anyFn = (AbortSignal as unknown as { any?: (sigs: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === "function") return anyFn(real);
  // Fallback — small leak window, scoped to the lifetime of the caller's signal.
  const ctl = new AbortController();
  for (const s of real) {
    if (s.aborted) {
      ctl.abort();
      return ctl.signal;
    }
    s.addEventListener("abort", () => ctl.abort(), { once: true });
  }
  return ctl.signal;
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

  try {
    context.onProgress?.("Starting download...");
    const entry = await downloadManager.startDownload(url, filename);
    entryId = entry.id;

    // Stream progress updates to the chat via onProgress (throttled)
    let lastReportAt = 0;
    progressHandler = (id: string) => {
      if (id !== entry.id) return;
      const current = downloadManager.getDownload(entry.id);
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
    downloadManager.on("update", progressHandler);

    // Initial progress hint when the size is already known
    const startState = downloadManager.getDownload(entry.id);
    if (startState?.total) {
      context.onProgress?.(`Downloading 0% of ${(startState.total / 1024 / 1024).toFixed(1)} MB`);
    }

    // Compose the caller's signal with a 5-minute timeout.
    timeoutHandle = setTimeout(() => timeoutCtl.abort(), DOWNLOAD_TIMEOUT_MS);
    const composedSignal = composeSignals(context.signal, timeoutCtl.signal);

    const completed = await downloadManager.waitForCompletion(entry.id, {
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
      downloadManager.removeListener("update", progressHandler);
    }
  }
});
