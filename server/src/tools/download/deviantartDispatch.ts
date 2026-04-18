/**
 * deviantartDispatch — Pure download logic extracted from download_deviantart tool.
 *
 * dispatchDeviantart(url, options, ctx) is the callable entry point.
 * downloadDeviantart.ts still owns tool registration; Task 5 removes it.
 */
import { runAsUser } from "../../services/tools/sandbox.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { downloadManager } from "../../services/downloadManager.js";
import { mkdirSync, statSync, readdirSync } from "fs";
import { DOWNLOADS_DIR } from "../../config/paths.js";
import { join } from "path";

const log = createLogger("da-download");

const DA_DIR = join(DOWNLOADS_DIR, "deviantart");

/** Image/media extensions to register in DownloadManager */
const MEDIA_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "tiff", "mp4", "webm"]);

export interface DeviantartDispatchContext {
  convId: string;
  cwd: string;
  onProgress?: (status: string) => void;
  signal?: AbortSignal;
}

export interface DeviantartDispatchOptions {
  range?: string;   // gallery-dl --range (e.g. "1-10")
  limit?: number;   // max items; maps to --range "1-N" if range not set
  // Future site-specific options can be added here.
}

export async function dispatchDeviantart(
  url: string,
  options: DeviantartDispatchOptions,
  ctx: DeviantartDispatchContext,
): Promise<string> {
  if (!url) return "Error: url is required.";

  if (!url.includes("deviantart.com") && !url.includes("sta.sh")) {
    return "Error: URL must be a DeviantArt or Sta.sh URL.";
  }

  // ── Safe default limit ──
  // If the caller didn't supply a limit, return early and ask the model to
  // confirm with the user how many images they want (same pattern as the
  // YouTube playlist guard).
  if (options.limit == null) {
    return (
      "No limit was specified. DeviantArt galleries can contain thousands of images. " +
      "Please ask the user how many images they would like to download, then call " +
      "download_deviantart again with an explicit limit parameter. " +
      "Suggest a default of 50 if the user has no preference."
    );
  }

  const limit = options.limit ?? 0;

  // ── Ensure destination exists (before any runAsUser that uses DA_DIR as cwd) ──
  mkdirSync(DA_DIR, { recursive: true });

  // ── Verify gallery-dl is available ──
  const probe = await runAsUser("gallery-dl --version", { cwd: DOWNLOADS_DIR, timeout: 5000 });
  if (probe.exitCode !== 0) {
    return (
      "Error: gallery-dl is not installed. Install with: pipx install gallery-dl\n" +
      "Or: pip install --user gallery-dl"
    );
  }

  // ── Snapshot existing files to detect new downloads ──
  const beforeFiles = new Set<string>();
  try {
    for (const f of readdirSync(DA_DIR)) beforeFiles.add(f);
  } catch { /* empty dir */ }

  // ── Build command ──
  // Shell-escape the URL by single-quoting it (replace internal ' with '"'"')
  const safeUrl = "'" + url.replace(/'/g, "'\"'\"'") + "'";
  const rangeFlag = limit > 0 ? `--range 1-${limit}` : "";
  const cmd = [
    "gallery-dl",
    "-d", `'${DA_DIR}'`,
    "-f", "'/O'",
    "--no-mtime",
    "--no-part",
    rangeFlag,
    safeUrl,
    "2>&1",
  ].filter(Boolean).join(" ");

  ctx.onProgress?.("Starting DeviantArt download...");
  log.info(`Downloading from ${url}${limit > 0 ? ` (limit: ${limit})` : ""}`);

  // ── Execute gallery-dl with progress reporting ──
  let lastProgressAt = 0;
  const THROTTLE_MS = 1000;
  let fileCount = 0;

  const result = await runAsUser(cmd, {
    cwd: DA_DIR,
    timeout: 600_000, // 10 minutes — large galleries can be slow
    onStdout: (line) => {
      const status = parseGalleryDlProgress(line);
      if (status) {
        if (status.type === "file") fileCount++;
        if (ctx.onProgress) {
          const now = Date.now();
          if (now - lastProgressAt >= THROTTLE_MS) {
            lastProgressAt = now;
            const prefix = fileCount > 0 ? `[${fileCount}] ` : "";
            ctx.onProgress(`${prefix}${status.text}`);
          }
        }
      }
    },
  });

  // ── Register new files with DownloadManager ──
  const newFiles: string[] = [];
  try {
    for (const f of readdirSync(DA_DIR)) {
      if (!beforeFiles.has(f)) {
        const ext = f.split(".").pop()?.toLowerCase() ?? "";
        if (MEDIA_EXT.has(ext)) {
          newFiles.push(f);
          const filePath = join(DA_DIR, f);
          try {
            const size = statSync(filePath).size;
            downloadManager.registerCompleted({
              url,
              filename: f,
              destPath: filePath,
              totalBytes: size,
            });
          } catch (err) {
            log.warn(`Failed to register ${f}: ${err}`);
          }
        }
      }
    }
  } catch (err) {
    log.warn(`Failed to scan download dir: ${getErrorMessage(err)}`);
  }

  // ── Build result string ──
  if (result.exitCode === 0) {
    if (newFiles.length === 0 && fileCount === 0) {
      return `No new artwork downloaded from ${url} — files may already exist in ${DA_DIR}`;
    }
    const summary = newFiles.length > 0
      ? `Downloaded ${newFiles.length} file${newFiles.length === 1 ? "" : "s"} to ${DA_DIR}`
      : `Processed ${fileCount} file${fileCount === 1 ? "" : "s"} — ${DA_DIR}`;
    const listing = newFiles.slice(0, 20).map((f) => `  - ${f}`).join("\n");
    const more = newFiles.length > 20 ? `\n  ... and ${newFiles.length - 20} more` : "";
    return `${summary}\n${listing}${more}`;
  }

  // Extract meaningful error lines
  const output = result.stderr || result.stdout;
  const errorLines = output
    .split("\n")
    .filter((l: string) => l.includes("error") || l.includes("ERROR") || l.includes("403") || l.includes("401") || l.includes("404"))
    .slice(0, 5)
    .join("\n");

  return `gallery-dl failed (exit ${result.exitCode}): ${errorLines || output.slice(0, 500)}`;
}

/**
 * Parse gallery-dl stdout into progress information.
 *
 * In a real (non-simulate) run, gallery-dl outputs:
 *   /home/user/Downloads/deviantart/filename.png   (saved file path)
 *   [deviantart][info] Requesting ...              (info messages)
 *   [download][info] Writing ...                   (write status)
 */
function parseGalleryDlProgress(
  line: string,
): { type: "file" | "info"; text: string } | null {
  // Actual file download path (absolute path output from gallery-dl)
  if (line.startsWith("/") && !line.startsWith("[")) {
    const filename = line.split("/").pop()?.trim();
    if (filename) return { type: "file", text: `Saved ${filename}` };
  }

  // Info/warning messages from gallery-dl
  const infoMatch = line.match(/\[[\w.-]+\]\[(?:info|warning)\]\s*(.+)/);
  if (infoMatch) {
    return { type: "info", text: infoMatch[1] };
  }

  return null;
}
