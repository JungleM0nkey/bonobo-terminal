/**
 * youtubeDispatch — Pure download logic extracted from download_youtube tool.
 *
 * dispatchYoutube(url, options, ctx) is the callable entry point.
 * downloadYoutube.ts still owns tool registration; Task 5 removes it.
 */
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { runAsUser } from "../../services/tools/sandbox.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { createLogger } from "../../utils/logger.js";
import { downloadManager } from "../../services/downloadManager.js";
import { statSync } from "fs";
import { DOWNLOADS_DIR } from "../../config/paths.js";

const log = createLogger("yt-download");

export interface YoutubeDispatchContext {
  convId: string;
  cwd: string;
  onProgress?: (status: string) => void;
  signal?: AbortSignal;
  uploadedImagePath?: string;
}

export interface YoutubeDispatchOptions {
  format?: string;      // "video" | "audio"; defaults to "video"
  playlist?: boolean;   // explicit playlist opt-in
  // future site-specific fields can be added here without schema churn
}

export async function dispatchYoutube(
  url: string,
  options: YoutubeDispatchOptions,
  ctx: YoutubeDispatchContext,
): Promise<string> {
  const format = options.format ?? "video";
  const playlistExplicit = options.playlist !== undefined;
  const playlist = options.playlist === true;

  // Detect playlist URLs where the model hasn't made an explicit choice yet.
  // If playlist param was explicitly set (true or false), the model already decided — skip the guard.
  const hasPlaylistParam = /[?&]list=/.test(url) || /\/playlist\?/.test(url);
  if (hasPlaylistParam && !playlistExplicit) {
    return "This URL contains a playlist. Please confirm with the user: do they want just the single video, or the full playlist? " +
      "Call again with playlist: true to download the entire playlist, or playlist: false for just the single video.";
  }

  // ── Try local yt-dlp first (saves to ~/Downloads on this machine) ──
  ctx.onProgress?.("Starting download...");
  const localResult = await tryYtdlp(url, format, playlist, (status) => ctx.onProgress?.(status));
  if (localResult.startsWith("Downloaded")) return localResult;

  // ── Fallback: queue on MeTube (downloads to melmbox, not local) ────
  log.info(`Local yt-dlp failed (${localResult.slice(0, 80)}), trying MeTube`);
  ctx.onProgress?.("Queuing on MeTube (remote)...");
  const metubeResult = await tryMetube(url, format);
  if (metubeResult) return metubeResult + " (note: file downloads to melmbox, not local)";

  // Both failed — return the local yt-dlp error
  return localResult;
}

/**
 * Try to queue the download via MeTube MCP server.
 * Returns a result string on success, or null if MeTube is unavailable.
 */
async function tryMetube(url: string, format: string): Promise<string | null> {
  try {
    // Check if MeTube server is connected
    const connected = mcpClient.getConnectedServers();
    if (!connected.includes("metube")) {
      log.info("MeTube MCP not connected, skipping");
      return null;
    }

    const quality = format === "audio" ? "audio" : "best";
    const result = await mcpClient.callTool("metube", "metube_add_download", {
      url,
      quality,
    });

    if (result.isError) {
      const errorText = extractMcpText(result);
      log.warn(`MeTube returned error: ${errorText}`);
      return null; // fall through to yt-dlp
    }

    const text = extractMcpText(result);
    return `Queued on MeTube: ${text}`;
  } catch (err) {
    log.warn(`MeTube call failed: ${getErrorMessage(err)}`);
    return null; // fall through to yt-dlp
  }
}

/**
 * Parse yt-dlp stdout line into a progress status string.
 * Returns null for lines that aren't progress-relevant.
 *
 * yt-dlp output patterns:
 *   [download]  45.2% of  15.84MiB at  2.34MiB/s ETA 00:05
 *   [download] 100% of  15.84MiB in 00:06
 *   [download] file.mp4 has already been downloaded
 *   [Merger] Merging formats into "file.mp4"
 *   [ExtractAudio] Destination: file.mp3
 */
function parseYtdlpProgress(line: string): string | null {
  // Download percentage: "[download]  45.2% of 15.84MiB at 2.34MiB/s ETA 00:05"
  const pctMatch = line.match(/\[download\]\s+([\d.]+)%\s+of\s+~?([\d.]+\S+)(?:\s+at\s+([\d.]+\S+))?(?:\s+ETA\s+(\S+))?/);
  if (pctMatch) {
    const pct = pctMatch[1];
    const size = pctMatch[2];
    const speed = pctMatch[3];
    const eta = pctMatch[4];
    let status = `Downloading ${pct}% of ${size}`;
    if (speed) status += ` (${speed})`;
    if (eta && eta !== "Unknown") status += ` ETA ${eta}`;
    return status;
  }

  // Already downloaded
  if (line.includes("has already been downloaded")) {
    return "Already downloaded";
  }

  // Merging formats
  if (line.includes("[Merger]") || line.includes("Merging formats")) {
    return "Merging video + audio...";
  }

  // Audio extraction
  if (line.includes("[ExtractAudio]")) {
    return "Extracting audio...";
  }

  // Post-processing
  if (line.includes("[PostProcessor]") || line.includes("[FixupM3u8]")) {
    return "Post-processing...";
  }

  return null;
}

/**
 * Download using local yt-dlp. Saves to ~/Downloads.
 * Reports real-time progress via the onProgress callback.
 */
async function tryYtdlp(
  url: string,
  format: string,
  playlist: boolean,
  onProgress?: (status: string) => void,
): Promise<string> {
  try {
    await runAsUser(`mkdir -p "${DOWNLOADS_DIR}"`, { cwd: DOWNLOADS_DIR });

    const formatFlag = format === "audio" ? "-x --audio-format mp3" : "";
    // --no-playlist: only download the single video, even if URL contains &list= param.
    // --yes-playlist: explicitly download the full playlist when the user confirmed.
    const playlistFlag = playlist ? "--yes-playlist" : "--no-playlist";
    const cmd = `yt-dlp ${playlistFlag} ${formatFlag} -o "${DOWNLOADS_DIR}/%(title)s [%(id)s].%(ext)s" --newline ${JSON.stringify(url)} 2>&1`;

    // Throttle progress updates to avoid flooding SSE (max 1 per second)
    let lastProgressAt = 0;
    const THROTTLE_MS = 1000;

    const result = await runAsUser(cmd, {
      cwd: DOWNLOADS_DIR,
      timeout: playlist ? 1_800_000 : 180_000, // 30 min for playlists, 3 min for single
      onStdout: (line) => {
        const status = parseYtdlpProgress(line);
        if (status && onProgress) {
          const now = Date.now();
          if (now - lastProgressAt >= THROTTLE_MS) {
            lastProgressAt = now;
            onProgress(status);
          }
        }
      },
    });

    if (result.exitCode === 0) {
      // Extract filename from yt-dlp output (avoid dumping 50K of progress)
      const output = result.stdout;
      const mergeMatch = output.match(/Merging formats into "(.+)"/);
      const destMatch = output.match(/Destination:\s*(.+)/);
      const alreadyMatch = output.match(/\[download\] (.+) has already been downloaded/);
      const filename = mergeMatch?.[1] ?? alreadyMatch?.[1] ?? destMatch?.[1] ?? "file";

      // Register in DownloadManager so it shows in the Downloads tab
      try {
        const filePath = filename.startsWith("/") ? filename : `${DOWNLOADS_DIR}/${filename.split("/").pop()}`;
        let fileSize = 0;
        try { fileSize = statSync(filePath).size; } catch { /* best effort */ }
        const baseName = filePath.split("/").pop() ?? filename;
        downloadManager.registerCompleted({
          url,
          filename: baseName,
          destPath: filePath,
          totalBytes: fileSize,
        });
      } catch (err) {
        log.warn(`Failed to register download in manager: ${err}`);
      }

      return `Downloaded (local yt-dlp): ${filename}`;
    }

    // Extract just the error lines, not progress output
    const stderr = result.stderr || result.stdout;
    const errorLines = stderr
      .split("\n")
      .filter((l: string) => l.includes("ERROR") || l.includes("error"))
      .slice(0, 3)
      .join("\n");

    return `yt-dlp failed (exit ${result.exitCode}): ${errorLines || stderr.slice(0, 300)}`;
  } catch (err) {
    return `yt-dlp error: ${getErrorMessage(err)}`;
  }
}
