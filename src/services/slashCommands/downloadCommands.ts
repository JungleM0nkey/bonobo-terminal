/**
 * Download commands: /download
 */

import { useAppStore } from "../../stores/appStore";
import { startDownload } from "../downloadService";
import type { CommandResult } from "./types";

export async function handleDownloadCommand(args: string): Promise<CommandResult> {
  const url = args.trim();
  if (!url) {
    return { systemMessage: "Usage: `/download <url>`\n\nExample: `/download https://example.com/model.gguf`" };
  }

  try {
    new URL(url);
  } catch {
    return { systemMessage: `Invalid URL: \`${url}\`` };
  }

  try {
    const item = await startDownload(url);
    useAppStore.getState().addDownload(item);

    return {
      systemMessage: `Download started: **${item.filename}**\n\nCheck the Downloads tab for progress.`,
      toast: true,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start download";
    return { systemMessage: `Download failed: ${message}` };
  }
}
