import { rmSync } from "node:fs";
import { createLogger } from "../../../utils/logger.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { runCmd } from "../../../utils/systemVariant.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";

const log = createLogger("updater");

export interface DownloadProgress {
  downloaded: number;
  total: number;
  percent: number;
}

/** Stream-fetch with retries; reports byte-progress on each MiB boundary. */
export async function downloadAsset(
  url: string,
  destPath: string,
  expectedSize: number,
  onProgress: (p: DownloadProgress) => void,
): Promise<void> {
  const maxRetries = 3;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const dlProxy = getProxyForUrl(url, "web");
      const res = await fetch(url, { redirect: "follow", ...(dlProxy ? { proxy: dlProxy } : {}) } as RequestInit);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const contentLength = parseInt(res.headers.get("content-length") ?? "0", 10);
      if (contentLength > 0 && contentLength !== expectedSize) {
        log.warn(`Content-Length mismatch: expected ${expectedSize}, got ${contentLength}`);
      }

      const body = res.body;
      if (!body) throw new Error("Empty response body");

      const file = Bun.file(destPath);
      const writer = file.writer();
      let downloaded = 0;

      for await (const chunk of body) {
        writer.write(chunk);
        downloaded += chunk.byteLength;
        if (downloaded % (1024 * 1024) < chunk.byteLength) {
          onProgress({
            downloaded,
            total: contentLength || expectedSize,
            percent: contentLength ? Math.round((downloaded / contentLength) * 100) : 0,
          });
        }
      }
      await writer.end();

      if (contentLength > 0 && downloaded !== contentLength) {
        rmSync(destPath, { force: true });
        throw new Error(`Download incomplete: got ${downloaded} bytes, expected ${contentLength}`);
      }

      return;
    } catch (err) {
      log.error(`download attempt ${attempt}/${maxRetries} failed: ${getErrorMessage(err)}`);
      rmSync(destPath, { force: true });
      if (attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
    }
  }
}

/** Throws when free bytes on baseDir's filesystem fall below assetSize * 2.5. */
export async function checkDiskSpace(baseDir: string, assetSize: number): Promise<void> {
  const required = Math.ceil(assetSize * 2.5);
  const dfOut = await runCmd(["df", "--output=avail", "-B1", baseDir]);
  if (!dfOut) return;
  const lines = dfOut.trim().split("\n");
  const avail = parseInt(lines[lines.length - 1].trim(), 10);
  if (Number.isFinite(avail) && avail < required) {
    throw new Error(
      `Insufficient disk space: need ${(required / 1e9).toFixed(1)} GB, ` +
      `have ${(avail / 1e9).toFixed(1)} GB`,
    );
  }
}

export async function chmodBinaries(dir: string): Promise<void> {
  await runCmd(["find", dir, "-type", "f", "-exec", "chmod", "755", "{}", "+"]);
}
