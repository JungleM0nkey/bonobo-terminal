/**
 * deviantartDispatch — Pure download logic for DeviantArt, dispatched by download_media.
 *
 * dispatchDeviantart(url, options, ctx) is the callable entry point.
 *
 * Live progress is parsed via {@link parseGalleryDlLine} and streamed into
 * the DownloadCoordinator using the external-source API. Each saved file is
 * registered as an external entry inside a DownloadGroup so the Downloads
 * tab can show the batch as a single unit.
 */
import { runAsUser } from "../../services/tools/runAsUser.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { downloadCoordinator } from "../../services/downloadCoordinator/index.js";
import { parseGalleryDlLine } from "../../services/downloadCoordinator/parsers/galleryDlProgress.js";
import type { DownloadGroup } from "../../services/downloadCoordinator/types.js";
import { mkdirSync, statSync } from "fs";
import { DOWNLOADS_DIR } from "../../config/paths.js";
import { join } from "path";

const log = createLogger("da-download");

const DA_DIR = join(DOWNLOADS_DIR, "deviantart");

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
      "download_media again with an explicit limit parameter. " +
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

  // ── Execute gallery-dl with live coordinator updates ──
  // Group is created lazily on first fileSaved so a "no new artwork" run
  // doesn't leave behind an empty group that would confuse _evaluateGroup.
  //
  // IMPORTANT: members register in "downloading" state and are marked
  // complete in a sweep AFTER the runAsUser loop returns. We can't mark
  // them complete inline because gallery-dl saves files sequentially:
  // marking member 1 complete while no other members exist would transition
  // the group to "complete" via _evaluateGroup, and the very next
  // registerExternal would throw ("group not accepting new members").
  // The members + sizes are queued here and drained below.
  let group: DownloadGroup | null = null;
  let lastProgressAt = 0;
  const THROTTLE_MS = 1000;
  let fileCount = 0;
  const newFilenames: string[] = [];
  const pendingCompletions: Array<{ id: string; size: number }> = [];

  const result = await runAsUser(cmd, {
    cwd: DA_DIR,
    timeout: 600_000, // 10 minutes — large galleries can be slow
    onStdout: (line) => {
      const ev = parseGalleryDlLine(line);
      if (!ev) return;

      if (ev.kind === "fileSaved") {
        const filename = ev.path.split("/").pop() ?? "file";
        try {
          const stats = statSync(ev.path);
          if (!group) {
            group = downloadCoordinator.createGroup({
              kind: "yt-dlp-playlist",
              meta: { url, source: "gallery-dl", primaryFilename: filename },
            });
          }
          const entry = downloadCoordinator.registerExternal({
            url,
            filename,
            destPath: ev.path,
            source: "gallery-dl",
            groupId: group.id,
          });
          pendingCompletions.push({ id: entry.id, size: stats.size });
          fileCount++;
          newFilenames.push(filename);
          if (ctx.onProgress) {
            const now = Date.now();
            if (now - lastProgressAt >= THROTTLE_MS) {
              lastProgressAt = now;
              ctx.onProgress(`[${fileCount}] Saved ${filename}`);
            }
          }
        } catch (err) {
          log.warn(`Failed to register ${filename}: ${getErrorMessage(err)}`);
        }
        return;
      }

      if (ev.kind === "info" && ctx.onProgress) {
        const now = Date.now();
        if (now - lastProgressAt >= THROTTLE_MS) {
          lastProgressAt = now;
          ctx.onProgress(ev.message);
        }
      }
    },
  });

  // Drain pending completions. With no post-processor registered, the last
  // markExternalComplete call drives _evaluateGroup → group:complete in one
  // shot once every member is complete.
  if (result.exitCode === 0) {
    for (const pending of pendingCompletions) {
      downloadCoordinator.markExternalComplete(pending.id, { totalBytes: pending.size });
    }
  }

  // ── Build result string ──
  if (result.exitCode === 0) {
    if (newFilenames.length === 0) {
      // No fileSaved events fired — nothing to track. The lazy-group strategy
      // means there's no empty group to clean up either.
      return `No new artwork downloaded from ${url} — files may already exist in ${DA_DIR}`;
    }
    // markExternalComplete(...) on each member already drives the group state
    // machine: with no post-processor, _evaluateGroup transitions
    // downloading → complete immediately once the last member is marked done,
    // which is exactly what happens above.
    const summary =
      `Downloaded ${newFilenames.length} file${newFilenames.length === 1 ? "" : "s"} to ${DA_DIR}`;
    const listing = newFilenames.slice(0, 20).map((f) => `  - ${f}`).join("\n");
    const more =
      newFilenames.length > 20 ? `\n  ... and ${newFilenames.length - 20} more` : "";
    return `${summary}\n${listing}${more}`;
  }

  // Non-zero exit — fail the group so any partial members get rolled into
  // a single group:error on the SSE feed.
  if (group !== null) {
    try {
      await downloadCoordinator.cancelGroup((group as DownloadGroup).id);
    } catch (err) {
      log.warn(`cancelGroup after gallery-dl failure threw: ${getErrorMessage(err)}`);
    }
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
