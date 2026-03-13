import { registerTool } from "../services/toolExecutor.js";
import { downloadManager } from "../services/downloadManager.js";
import { getErrorMessage } from "../utils/errorMessage.js";

registerTool("download_file", async (args) => {
  const url = String(args.url ?? "");
  const filename = args.filename ? String(args.filename) : undefined;

  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "Error: URL must start with http:// or https://";
  }

  try {
    const entry = await downloadManager.startDownload(url, filename);

    // Wait briefly for metadata (total size) to be resolved
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 3000);
      const check = (id: string) => {
        if (id !== entry.id) return;
        const current = downloadManager.getDownload(entry.id);
        if (current && (current.total > 0 || current.status === "error")) {
          downloadManager.removeListener("update", check);
          clearTimeout(timeout);
          resolve();
        }
      };
      downloadManager.on("update", check);
    });

    const current = downloadManager.getDownload(entry.id);
    if (current?.status === "error") {
      return `Error: Download failed — ${current.error}`;
    }

    const sizeStr = current?.total
      ? `${(current.total / 1024 / 1024).toFixed(1)} MB`
      : "unknown size";

    return `Download started: ${current?.filename ?? entry.filename} (${sizeStr})\nDownload ID: ${entry.id}\nDestination: ${current?.destPath ?? entry.destPath}\n\nThe user can track progress in the Downloads tab.`;
  } catch (err) {
    const message = getErrorMessage(err);
    return `Error: Failed to start download — ${message}`;
  }
});
