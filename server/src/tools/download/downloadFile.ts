import { registerTool } from "../../services/tools/toolExecutor.js";
import { downloadManager } from "../../services/downloadManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { LIMITS } from "../../config/limits.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";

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

  try {
    context.onProgress?.("Starting download...");
    const entry = await downloadManager.startDownload(url, filename);

    // Stream progress updates to the chat via onProgress
    let lastReportAt = 0;
    const THROTTLE_MS = 2000;

    const progressHandler = (id: string) => {
      if (id !== entry.id) return;
      const current = downloadManager.getDownload(entry.id);
      if (!current) return;

      const now = Date.now();
      if (now - lastReportAt < THROTTLE_MS) return;
      lastReportAt = now;

      if (current.status === "downloading" && current.total > 0) {
        const pct = current.percent.toFixed(0);
        const sizeMB = (current.total / 1024 / 1024).toFixed(1);
        context.onProgress?.(`Downloading ${pct}% of ${sizeMB} MB`);
      }
    };
    downloadManager.on("update", progressHandler);

    // Wire abort signal to cancel the download when the context signal fires
    const abortHandler = () => {
      downloadManager.cancelDownload(entry.id);
    };
    context.signal?.addEventListener("abort", abortHandler, { once: true });

    // Wait for the download to complete (or error)
    const result = await new Promise<string>((resolve) => {
      // Check if already done (small files may finish instantly)
      const check = () => {
        // If the signal was aborted, treat as cancellation
        if (context.signal?.aborted) {
          cleanup();
          resolve("Error: Download cancelled");
          return true;
        }
        const current = downloadManager.getDownload(entry.id);
        if (!current) {
          cleanup();
          resolve("Error: Download entry disappeared");
          return true;
        }
        if (current.status === "complete") {
          cleanup();
          const sizeMB = current.total > 0
            ? ` (${(current.total / 1024 / 1024).toFixed(1)} MB)`
            : "";
          resolve(`Downloaded: ${current.filename}${sizeMB}\nDestination: ${current.destPath}`);
          return true;
        }
        if (current.status === "error") {
          cleanup();
          resolve(`Error: Download failed — ${current.error}`);
          return true;
        }
        return false;
      };

      const completionHandler = (id: string) => {
        if (id !== entry.id) return;
        check();
      };

      // 5-minute timeout for the download
      const timeout = setTimeout(() => {
        cleanup();
        downloadManager.cancelDownload(entry.id);
        resolve("Error: Download timed out after 5 minutes");
      }, 300_000);

      const cleanup = () => {
        downloadManager.removeListener("update", progressHandler);
        downloadManager.removeListener("update", completionHandler);
        context.signal?.removeEventListener("abort", abortHandler);
        clearTimeout(timeout);
      };

      downloadManager.on("update", completionHandler);

      // Immediate check in case it's already done
      if (!check()) {
        // Report initial status
        const current = downloadManager.getDownload(entry.id);
        if (current?.total) {
          context.onProgress?.(`Downloading 0% of ${(current.total / 1024 / 1024).toFixed(1)} MB`);
        }
      }
    });

    return result;
  } catch (err) {
    const message = getErrorMessage(err);
    return `Error: Failed to start download — ${message}`;
  }
});
