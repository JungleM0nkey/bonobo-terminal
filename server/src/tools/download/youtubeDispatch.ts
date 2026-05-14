/**
 * youtubeDispatch — Pure download logic for YouTube, dispatched by download_media.
 *
 * dispatchYoutube(url, options, ctx) is the callable entry point.
 *
 * Live progress is parsed via {@link parseYtDlpLine} and streamed into the
 * DownloadCoordinator using the external-source API, so a yt-dlp run shows
 * up in the Downloads tab in real time.
 */
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { runAsUser } from "../../services/tools/runAsUser.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { extractMcpText } from "../../utils/mcpHelpers.js";
import { createLogger } from "../../utils/logger.js";
import { downloadCoordinator } from "../../services/downloadCoordinator/index.js";
import { parseYtDlpLine } from "../../services/downloadCoordinator/parsers/ytDlpProgress.js";
import { statSync } from "fs";
import { DOWNLOADS_DIR } from "../../config/paths.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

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

  // ── Fallback: queue on the media-download capability (remote host) ──
  log.info(`Local yt-dlp failed (${localResult.slice(0, 80)}), trying media-download capability`);
  ctx.onProgress?.("Queuing on remote media-download host...");
  const viaResolver = await tryMetubeViaResolver(url, format);
  if (viaResolver) return viaResolver + " (note: file downloads to the configured media-download host)";

  // ── Legacy MCP fallback when no capability provider is bound ───────
  const metubeResult = await tryMetube(url, format);
  if (metubeResult) return metubeResult + " (note: file downloads to the configured media-download host)";

  // Both failed — return the local yt-dlp error
  return localResult;
}

/**
 * Try to queue the download via the media-download capability resolver.
 * Returns a result string on success, or null when no provider is bound
 * (or the submit call fails).
 */
async function tryMetubeViaResolver(url: string, format: string): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("media-download");
    if (!client) return null;
    const { jobId } = await client.submit(url, { format });
    return `Submitted to media-download capability (queue id: ${jobId})`;
  } catch (err) {
    log.warn(`media-download resolver failed: ${getErrorMessage(err)}`);
    return null;
  }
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

// Avoid the runtime cost of importing the full unit registry — these lookup
// tables match the parser exactly and only fire on emitted progress lines.
const SIZE_UNITS = [
  { unit: "B", div: 1 },
  { unit: "KiB", div: 1024 },
  { unit: "MiB", div: 1024 * 1024 },
  { unit: "GiB", div: 1024 * 1024 * 1024 },
];

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0B";
  // Pick the largest unit that keeps the displayed number ≥1.
  let chosen = SIZE_UNITS[0]!;
  for (const candidate of SIZE_UNITS) {
    if (bytes / candidate.div >= 1) chosen = candidate;
  }
  const value = bytes / chosen.div;
  return `${value.toFixed(value < 10 ? 2 : 1)}${chosen.unit}`;
}

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "?";
  const s = Math.floor(seconds);
  if (s < 3600) {
    const mm = Math.floor(s / 60);
    const ss = s % 60;
    return `${mm}:${String(ss).padStart(2, "0")}`;
  }
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

/**
 * Download using local yt-dlp. Saves to ~/Downloads.
 * Reports real-time progress via the onProgress callback AND streams it
 * into the DownloadCoordinator so the Downloads tab updates live.
 *
 * Playlist note (deviation from spec, see Task 14 report): for v1, playlist
 * downloads are tracked as a single coordinator entry that completes once
 * yt-dlp returns 0. Per-video group/member tracking is deferred — the
 * interleaved playlist output makes that hard to demarcate cleanly.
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

    // Coordinator state for this run.
    let externalId: string | null = null;
    let lastTotal = 0;
    let lastDownloaded = 0;
    let alreadyDoneFinalized = false;
    let bridgeLastEmitAt = 0;
    const BRIDGE_THROTTLE_MS = 1000;

    const result = await runAsUser(cmd, {
      cwd: DOWNLOADS_DIR,
      timeout: playlist ? 1_800_000 : 180_000, // 30 min for playlists, 3 min for single
      onStdout: (line) => {
        const ev = parseYtDlpLine(line);
        if (!ev) return;

        if (ev.kind === "destination" || ev.kind === "alreadyDone") {
          // Register only once (the first destination/alreadyDone wins).
          // Subsequent destination lines (e.g. audio post-processing) are
          // ignored to avoid double-tracking.
          if (externalId !== null) return;

          const filename = ev.path.split("/").pop() ?? "file";
          const entry = downloadCoordinator.registerExternal({
            url,
            filename,
            destPath: ev.path,
            source: "yt-dlp",
          });
          externalId = entry.id;

          if (ev.kind === "alreadyDone") {
            // Terminal at registration time — stat the file for an
            // authoritative size and mark complete.
            let bytes = 0;
            try { bytes = statSync(ev.path).size; } catch { /* best effort */ }
            downloadCoordinator.markExternalComplete(externalId, { totalBytes: bytes });
            alreadyDoneFinalized = true;
            onProgress?.("Already downloaded");
          }
          return;
        }

        if (ev.kind === "progress" && externalId) {
          lastTotal = ev.totalBytes;
          lastDownloaded = Math.floor(ev.totalBytes * (ev.percent / 100));
          downloadCoordinator.reportExternalProgress(externalId, {
            downloaded: lastDownloaded,
            total: ev.totalBytes,
            speed: ev.speedBps ?? 0,
            percent: ev.percent,
          });
          // Bridge to the legacy onProgress(string) channel for SSE consumers
          // that haven't been moved to the coordinator yet. Throttle to once
          // per second so the chat stream doesn't flood.
          if (onProgress) {
            const now = Date.now();
            if (now - bridgeLastEmitAt >= BRIDGE_THROTTLE_MS) {
              bridgeLastEmitAt = now;
              let s = `Downloading ${ev.percent.toFixed(1)}% of ${formatSize(ev.totalBytes)}`;
              if (ev.speedBps) s += ` (${formatSize(ev.speedBps)}/s)`;
              if (ev.etaSeconds != null) s += ` ETA ${formatEta(ev.etaSeconds)}`;
              onProgress(s);
            }
          }
          return;
        }

        if (ev.kind === "merge" && externalId) {
          // The merged file may differ from the original destination on disk.
          // For v1 we leave the entry's destPath alone — the rename happens
          // on disk anyway and the final stat() in the success branch will
          // pick up the right size from the live destPath.
          if (onProgress) onProgress(`Merging into ${ev.path.split("/").pop()}`);
          return;
        }

        if (ev.kind === "complete" && externalId) {
          // Defer markComplete until exit code; this just signals 100%.
          downloadCoordinator.reportExternalProgress(externalId, {
            downloaded: lastTotal || lastDownloaded,
            total: lastTotal || lastDownloaded,
            speed: 0,
            percent: 100,
          });
          return;
        }
      },
    });

    if (result.exitCode === 0) {
      if (externalId && !alreadyDoneFinalized) {
        // Final stat() for an authoritative size; only mark complete if the
        // alreadyDone branch didn't already terminate the entry.
        const entry = downloadCoordinator.getDownload(externalId);
        if (entry && entry.status === "downloading") {
          let bytes = 0;
          try { bytes = statSync(entry.destPath).size; } catch { /* best effort */ }
          downloadCoordinator.markExternalComplete(externalId, { totalBytes: bytes });
        }
        return `Downloaded (local yt-dlp): ${entry?.filename ?? "file"}`;
      }
      if (alreadyDoneFinalized && externalId) {
        const entry = downloadCoordinator.getDownload(externalId);
        return `Downloaded (local yt-dlp): ${entry?.filename ?? "file"}`;
      }
      // No destination line was ever parsed (corrupt yt-dlp output).
      // Fall back to the legacy registerCompleted() path so the file is at
      // least visible in the Downloads tab. Mirrors the original behaviour.
      try {
        const output = result.stdout;
        const mergeMatch = output.match(/Merging formats into "(.+)"/);
        const destMatch = output.match(/Destination:\s*(.+)/);
        const alreadyMatch = output.match(/\[download\] (.+) has already been downloaded/);
        const filename = mergeMatch?.[1] ?? alreadyMatch?.[1] ?? destMatch?.[1] ?? "file";
        const filePath = filename.startsWith("/") ? filename : `${DOWNLOADS_DIR}/${filename.split("/").pop()}`;
        let fileSize = 0;
        try { fileSize = statSync(filePath).size; } catch { /* best effort */ }
        const baseName = filePath.split("/").pop() ?? filename;
        downloadCoordinator.registerCompleted({
          url,
          filename: baseName,
          destPath: filePath,
          totalBytes: fileSize,
          source: "yt-dlp",
        });
        return `Downloaded (local yt-dlp): ${filename}`;
      } catch (err) {
        log.warn(`Fallback registerCompleted failed: ${getErrorMessage(err)}`);
        return "Downloaded (local yt-dlp): file";
      }
    }

    // Non-zero exit — propagate the failure into the coordinator so the
    // entry doesn't sit stuck on "downloading" forever.
    if (externalId) {
      downloadCoordinator.markExternalError(externalId, `yt-dlp exit ${result.exitCode}`);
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
