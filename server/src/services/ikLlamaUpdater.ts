import {
  readFileSync, writeFileSync, existsSync, mkdirSync,
  renameSync, unlinkSync, symlinkSync, rmSync,
} from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { homedir } from "node:os";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { detectVariant, runCmd } from "../utils/systemVariant.js";
import { parseRelease, matchAsset } from "../utils/githubRelease.js";
import type { AssetInfo, GitHubRelease } from "../utils/githubRelease.js";

// Re-export extracted symbols so existing consumers keep working
export { detectVariant, detectAvxLevel, parseVariantString } from "../utils/systemVariant.js";
export type { BinaryVariant } from "../utils/systemVariant.js";
export { parseRelease, matchAsset } from "../utils/githubRelease.js";
export type { AssetInfo } from "../utils/githubRelease.js";

const log = createLogger("updater");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VersionInfo {
  build: number;
  commit: string;
  tag: string;
  installedAt: string;
  asset: string;
}

export interface VersionMetadata {
  current: VersionInfo | null;
  previous: VersionInfo | null;
  lastCheckAt: string | null;
}

export interface UpdateCheckResult {
  available: boolean;
  current: VersionInfo | null;
  latest: { build: number; commit: string; tag: string } | null;
  asset: AssetInfo | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VERSION_FILE = "version.json";
export const GITHUB_REPO = "Thireus/ik_llama.cpp";
const CHECK_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const DEFAULT_BINARIES_DIR = join(
  process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir(),
  ".bonobo/binaries/ik_llama",
);
const CHECK_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Version metadata persistence
// ---------------------------------------------------------------------------

export function readVersionMetadata(baseDir: string): VersionMetadata | null {
  const filePath = join(baseDir, VERSION_FILE);
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as VersionMetadata;
  } catch {
    return null;
  }
}

export function writeVersionMetadata(baseDir: string, meta: VersionMetadata): void {
  mkdirSync(baseDir, { recursive: true });
  const filePath = join(baseDir, VERSION_FILE);
  writeFileSync(filePath, JSON.stringify(meta, null, 2));
}

// ---------------------------------------------------------------------------
// IkLlamaUpdater class
// ---------------------------------------------------------------------------

export interface InstallProgress {
  phase: "idle" | "checking" | "downloading" | "extracting" | "installing" | "complete" | "error";
  percent: number;
  error: string | null;
}

export class IkLlamaUpdater extends EventEmitter {
  readonly baseDir: string;
  private _lastCheckResult: UpdateCheckResult | null = null;
  private _installing = false;
  private _progress: InstallProgress = { phase: "idle", percent: 0, error: null };

  constructor(baseDir?: string) {
    super();
    this.baseDir = baseDir ?? process.env.LLAMA_BINARIES_DIR ?? DEFAULT_BINARIES_DIR;

    // Track install phases from own events
    this.on("checking", () => { this._progress = { phase: "checking", percent: 0, error: null }; });
    this.on("downloading", (data: any) => { this._progress = { phase: "downloading", percent: data?.percent ?? 0, error: null }; });
    this.on("extracting", () => { this._progress = { phase: "extracting", percent: 0, error: null }; });
    this.on("installing", () => { this._progress = { phase: "installing", percent: 0, error: null }; });
    this.on("complete", () => { this._progress = { phase: "complete", percent: 100, error: null }; });
    this.on("error", (data: any) => { this._progress = { phase: "error", percent: 0, error: data?.message ?? "Unknown error" }; });
  }

  get lastCheckResult(): UpdateCheckResult | null {
    return this._lastCheckResult;
  }

  get installProgress(): InstallProgress {
    return this._progress;
  }

  getVersionMetadata(): VersionMetadata | null {
    return readVersionMetadata(this.baseDir);
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const meta = readVersionMetadata(this.baseDir);

    // Cache check: skip GitHub if checked recently AND we have a managed binary.
    // When current is null (source build), always hit GitHub so the user can
    // see what's available and install the first managed binary.
    if (meta?.lastCheckAt && meta.current) {
      const elapsed = Date.now() - new Date(meta.lastCheckAt).getTime();
      if (elapsed < CHECK_CACHE_TTL_MS) {
        const result: UpdateCheckResult = {
          available: false,
          current: meta.current,
          latest: null,
          asset: null,
        };
        this._lastCheckResult = result;
        return result;
      }
    }

    this.emit("checking");

    try {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
      };
      const token = process.env.GITHUB_TOKEN;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      // Fetch recent releases (not just /latest) because feature-branch releases
      // often lack variant-specific assets. We scan up to 10 releases and pick the
      // highest-build-number release that has a matching asset for this system.
      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`,
        {
          headers,
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        },
      );

      if (res.status === 403) {
        log.warn("GitHub API rate limited, skipping check");
        return { available: false, current: meta?.current ?? null, latest: null, asset: null };
      }

      if (!res.ok) {
        throw new Error(`GitHub API error: ${res.status}`);
      }

      const releases = (await res.json()) as GitHubRelease[];
      const variant = await detectVariant();
      const currentBuild = meta?.current?.build ?? 0;

      // Find the release with the highest build number that has a matching asset
      let bestRelease: { build: number; commit: string; tag: string } | null = null;
      let bestAsset: AssetInfo | null = null;

      for (const release of releases) {
        let parsed: ReturnType<typeof parseRelease>;
        try {
          parsed = parseRelease(release);
        } catch {
          continue; // Skip releases with unparseable tags
        }
        if (parsed.build <= currentBuild) continue;

        const asset = matchAsset(variant, parsed.assets);
        if (asset && (!bestRelease || parsed.build > bestRelease.build)) {
          bestRelease = { build: parsed.build, commit: parsed.commit, tag: parsed.tag };
          bestAsset = asset;
        }
      }

      // Update lastCheckAt
      const updatedMeta: VersionMetadata = {
        current: meta?.current ?? null,
        previous: meta?.previous ?? null,
        lastCheckAt: new Date().toISOString(),
      };
      writeVersionMetadata(this.baseDir, updatedMeta);

      const available = bestRelease !== null;
      if (available) {
        this.emit("update-available", { build: bestRelease!.build, commit: bestRelease!.commit });
      }

      const result: UpdateCheckResult = {
        available,
        current: meta?.current ?? null,
        latest: bestRelease,
        asset: bestAsset,
      };
      this._lastCheckResult = result;
      return result;
    } catch (err) {
      log.error(`check failed: ${getErrorMessage(err)}`);
      return { available: false, current: meta?.current ?? null, latest: null, asset: null };
    }
  }

  /**
   * Download and install the latest (or specified) release.
   * Mutex-guarded: concurrent calls return an error.
   */
  async install(tag?: string): Promise<void> {
    if (this._installing) {
      throw new Error("Update already in progress");
    }
    if (process.env.LLAMA_BINARY) {
      throw new Error(
        "Managed updates disabled: LLAMA_BINARY is set. Unset it to use managed binary updates.",
      );
    }

    this._installing = true;
    try {
      await this._installInner(tag);
    } catch (err) {
      // Ensure _progress transitions to "error" so frontend polling picks it up.
      // _installInner returns normally for its own error-emitting paths (rollback),
      // so this only fires for unhandled throws (no update, download fail, etc.).
      this.emit("error", { message: getErrorMessage(err) });
      throw err;
    } finally {
      this._installing = false;
    }
  }

  private async _installInner(tag?: string): Promise<void> {
    // 1. Determine what to install
    let releaseInfo: { build: number; commit: string; tag: string };
    let asset: AssetInfo;

    if (tag) {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${encodeURIComponent(tag)}`,
        { headers, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) },
      );
      if (!res.ok) throw new Error(`GitHub API error: ${res.status}`);
      const release = (await res.json()) as GitHubRelease;
      const parsed = parseRelease(release);
      releaseInfo = { build: parsed.build, commit: parsed.commit, tag: parsed.tag };
      const variant = await detectVariant();
      const matched = matchAsset(variant, parsed.assets);
      if (!matched) throw new Error(`No matching asset for variant: ${JSON.stringify(variant)}`);
      asset = matched;
    } else {
      const check = this._lastCheckResult?.available
        ? this._lastCheckResult
        : await this.checkForUpdates();
      if (!check.available || !check.latest || !check.asset) {
        const variant = await detectVariant();
        throw new Error(
          `No update available (no matching binary for ${variant.backend}` +
          `${variant.cudaVersion ? `-${variant.cudaVersion}` : ""}-${variant.avx})`,
        );
      }
      releaseInfo = check.latest;
      asset = check.asset;
    }

    mkdirSync(this.baseDir, { recursive: true });

    // 2. Pre-install safety: check unzip
    const unzipCheck = await runCmd(["which", "unzip"]);
    if (!unzipCheck) throw new Error("unzip not found — install it: sudo apt install unzip");

    // 3. Check disk space
    await this.checkDiskSpace(asset.size);

    // 4. Download
    const zipPath = join(this.baseDir, asset.name);
    this.emit("downloading", { asset: asset.name, size: asset.size });
    await this.downloadAsset(asset.url, zipPath, asset.size);

    // 5. Verify ZIP integrity
    this.emit("extracting");
    const unzipTest = await runCmd(["unzip", "-t", zipPath]);
    if (!unzipTest || unzipTest.includes("error")) {
      rmSync(zipPath, { force: true });
      throw new Error("ZIP integrity check failed");
    }

    // 6. Extract to temp dir
    const versionDir = `b${releaseInfo.build}-${releaseInfo.commit}`;
    const tmpDir = join(this.baseDir, `${versionDir}.tmp`);
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });

    const unzipProc = Bun.spawn(["unzip", "-o", zipPath, "-d", tmpDir], {
      stdout: "pipe",
      stderr: "pipe",
    });
    await unzipProc.exited;
    if (unzipProc.exitCode !== 0) {
      rmSync(tmpDir, { recursive: true, force: true });
      rmSync(zipPath, { force: true });
      throw new Error("Extraction failed");
    }

    // 7. Locate llama-server binary (up to 3 levels deep)
    const binaryPath = await this.findBinary(tmpDir, "llama-server", 3);
    if (!binaryPath) {
      rmSync(tmpDir, { recursive: true, force: true });
      rmSync(zipPath, { force: true });
      throw new Error("llama-server binary not found in extracted archive");
    }

    // 8. chmod 755 on all binaries
    await this.chmodBinaries(tmpDir);

    // 9. Verify ELF
    const fileCheck = await runCmd(["file", binaryPath]);
    if (!fileCheck?.includes("ELF")) {
      rmSync(tmpDir, { recursive: true, force: true });
      rmSync(zipPath, { force: true });
      throw new Error("llama-server is not a valid ELF binary");
    }

    this.emit("installing");

    // NOTE: We extract BEFORE draining/stopping (deviates from spec ordering)
    // to minimize downtime — extraction can take seconds on large archives.

    // 10. Drain active requests
    const { llamaManager } = await import("./llamaManager.js");
    const wasRunning = llamaManager.status === "running";
    if (wasRunning) {
      llamaManager.setDraining(true);
      const DRAIN_PAUSE_MS = 5_000;
      await new Promise<void>((resolve) => setTimeout(resolve, DRAIN_PAUSE_MS));
    }

    // 11. Stop llamaManager if running
    if (wasRunning) {
      try {
        await llamaManager.stop();
      } catch (err) {
        log.warn(`stop warning: ${getErrorMessage(err)}`);
      }
    }

    // 12. Rotate versions
    const meta = readVersionMetadata(this.baseDir);
    const finalDir = join(this.baseDir, versionDir);
    const symlinkPath = join(this.baseDir, "current");

    if (meta?.previous) {
      const oldPrevDir = join(this.baseDir, `b${meta.previous.build}-${meta.previous.commit}`);
      rmSync(oldPrevDir, { recursive: true, force: true });
    }

    rmSync(finalDir, { recursive: true, force: true });
    renameSync(tmpDir, finalDir);

    try { unlinkSync(symlinkPath); } catch { /* didn't exist */ }
    symlinkSync(versionDir, symlinkPath);

    // 13. Update version.json
    const newVersion: VersionInfo = {
      build: releaseInfo.build,
      commit: releaseInfo.commit,
      tag: releaseInfo.tag,
      installedAt: new Date().toISOString(),
      asset: asset.name,
    };
    writeVersionMetadata(this.baseDir, {
      current: newVersion,
      previous: meta?.current ?? null,
      lastCheckAt: meta?.lastCheckAt ?? null,
    });

    rmSync(zipPath, { force: true });

    // 14. Update llamaManager binary path
    const newBinaryPath = join(this.baseDir, "current/llama-server");
    llamaManager.updateBinaryPath(newBinaryPath);

    // 15. Restart if it was running
    if (wasRunning) {
      try {
        await llamaManager.start();
        llamaManager.setDraining(false);
        this.emit("complete", { build: releaseInfo.build });
      } catch (startErr) {
        log.error(`restart with new binary failed, rolling back: ${getErrorMessage(startErr)}`);
        llamaManager.setDraining(false);
        try {
          await this.rollback();
          this.emit("error", {
            message: `New binary failed to start, rolled back to previous: ${getErrorMessage(startErr)}`,
          });
        } catch (rollbackErr) {
          this.emit("error", {
            message: `Rollback also failed: ${getErrorMessage(rollbackErr)}`,
          });
        }
        return;
      }
    } else {
      llamaManager.setDraining(false);
      this.emit("complete", { build: releaseInfo.build });
    }
  }

  /** Download a file via streaming fetch, verifying Content-Length. */
  private async downloadAsset(url: string, destPath: string, expectedSize: number): Promise<void> {
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url, { redirect: "follow" });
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
            this.emit("downloading", {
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

  /** Check disk space: require assetSizeBytes * 2.5 free. */
  private async checkDiskSpace(assetSize: number): Promise<void> {
    const required = Math.ceil(assetSize * 2.5);
    const dfOut = await runCmd(["df", "--output=avail", "-B1", this.baseDir]);
    if (dfOut) {
      const lines = dfOut.trim().split("\n");
      const avail = parseInt(lines[lines.length - 1].trim(), 10);
      if (Number.isFinite(avail) && avail < required) {
        throw new Error(
          `Insufficient disk space: need ${(required / 1e9).toFixed(1)} GB, ` +
          `have ${(avail / 1e9).toFixed(1)} GB`,
        );
      }
    }
  }

  /** Find a binary by name, searching up to maxDepth levels deep. */
  private async findBinary(dir: string, name: string, maxDepth: number): Promise<string | null> {
    const findOut = await runCmd(["find", dir, "-maxdepth", String(maxDepth), "-name", name, "-type", "f"]);
    return findOut?.split("\n")[0] ?? null;
  }

  /** chmod 755 on all regular files in a directory. */
  private async chmodBinaries(dir: string): Promise<void> {
    await runCmd(["find", dir, "-type", "f", "-exec", "chmod", "755", "{}", "+"]);
  }

  /**
   * Roll back to the previous version.
   * Mutex-guarded with install().
   */
  async rollback(): Promise<void> {
    if (this._installing) {
      throw new Error("Update in progress — cannot rollback");
    }

    this._installing = true;
    try {
      await this._rollbackInner();
    } finally {
      this._installing = false;
    }
  }

  private async _rollbackInner(): Promise<void> {
    const meta = readVersionMetadata(this.baseDir);
    const { llamaManager } = await import("./llamaManager.js");

    if (!meta?.previous) {
      return this.fallbackToSourceBuild(llamaManager);
    }

    const currentSymlink = join(this.baseDir, "current");
    const prevDir = `b${meta.previous.build}-${meta.previous.commit}`;
    const prevFullDir = join(this.baseDir, prevDir);

    if (!existsSync(prevFullDir)) {
      return this.fallbackToSourceBuild(llamaManager);
    }

    const wasRunning = llamaManager.status === "running";
    if (wasRunning) {
      try { await llamaManager.stop(); } catch { /* best effort */ }
    }

    try { unlinkSync(currentSymlink); } catch { /* didn't exist */ }
    symlinkSync(prevDir, currentSymlink);

    if (meta.current) {
      const currDir = join(this.baseDir, `b${meta.current.build}-${meta.current.commit}`);
      rmSync(currDir, { recursive: true, force: true });
    }

    writeVersionMetadata(this.baseDir, {
      current: meta.previous,
      previous: null,
      lastCheckAt: meta.lastCheckAt,
    });

    llamaManager.updateBinaryPath(join(this.baseDir, "current/llama-server"));
    if (wasRunning) {
      try {
        await llamaManager.start();
      } catch (startErr) {
        log.error(`previous binary also failed: ${getErrorMessage(startErr)}`);
        return this.fallbackToSourceBuild(llamaManager);
      }
    }
  }

  /** Fallback to source build at ~/ik_llama.cpp/build/bin/llama-server. */
  private async fallbackToSourceBuild(llamaManager: any): Promise<void> {
    const home = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir();
    const sourceBuild = join(home, "ik_llama.cpp/build/bin/llama-server");
    if (existsSync(sourceBuild)) {
      log.warn(`falling back to source build: ${sourceBuild}`);
      llamaManager.updateBinaryPath(sourceBuild);
      try {
        if (llamaManager.status !== "running") await llamaManager.start();
      } catch {
        this.emit("error", { message: "All binary options exhausted. Set LLAMA_BINARY manually." });
      }
      return;
    }
    this.emit("error", { message: "No previous version, no source build. Set LLAMA_BINARY manually." });
    throw new Error("No previous version available for rollback and no source build found");
  }
}

// Singleton
export const ikLlamaUpdater = new IkLlamaUpdater();
