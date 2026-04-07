import {
  readFileSync, writeFileSync, existsSync, mkdirSync,
  renameSync, unlinkSync, symlinkSync, rmSync, copyFileSync,
  readdirSync, statSync, readlinkSync,
} from "node:fs";
import { join, relative } from "node:path";
import { EventEmitter } from "node:events";
import { homedir } from "node:os";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { detectVariant, runCmd } from "../utils/systemVariant.js";
import { parseRelease, matchAsset } from "../utils/githubRelease.js";
import type { AssetInfo, GitHubRelease } from "../utils/githubRelease.js";
import { USER_DATA_DIR } from "../config/paths.js";
import { findBinaryInDir } from "../utils/findBinary.js";
import { getProxyForUrl } from "../config/proxyConfig.js";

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
  latest: { build: number; commit: string; tag: string; publishedAt: string } | null;
  asset: AssetInfo | null;
}

export interface InstalledBuild {
  build: number;
  commit: string;
  dir: string;
  active: boolean;
  installedAt: string | null;
  asset: string | null;
  sizeBytes: number | null;
}

export interface SourceBuildInfo {
  commit: string;
  tag: string;
  date: string | null;
  path: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VERSION_FILE = "version.json";
export const GITHUB_REPO = "Thireus/ik_llama.cpp";
const CHECK_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const DEFAULT_BINARIES_DIR = join(USER_DATA_DIR, "binaries/ik_llama");
const CHECK_TIMEOUT_MS = 10_000;

/** Find llama-server binary in a build directory, searching up to 3 levels deep. */
function findLlamaServerBinary(buildDir: string): string | null {
  return findBinaryInDir(buildDir, "llama-server", 3);
}

// ---------------------------------------------------------------------------
// Source build detection
// ---------------------------------------------------------------------------

const SOURCE_BUILD_DIR = join(
  process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir(),
  "ik_llama.cpp",
);

export async function detectSourceBuild(): Promise<SourceBuildInfo | null> {
  const binaryPath = join(SOURCE_BUILD_DIR, "build/bin/llama-server");
  if (!existsSync(binaryPath)) return null;

  const describe = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "describe", "--tags", "--always"]);
  if (!describe) return null;

  // Parse formats like "t0002-550-g93ae47e1" or just "93ae47e1"
  const commitHash = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "rev-parse", "--short=7", "HEAD"]);
  const dateStr = await runCmd(["git", "-C", SOURCE_BUILD_DIR, "log", "-1", "--format=%ci"]);

  return {
    commit: commitHash ?? describe,
    tag: describe,
    date: dateStr ?? null,
    path: binaryPath,
  };
}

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
  const tmpPath = `${filePath}.tmp`;
  const bakPath = `${filePath}.bak`;
  const content = JSON.stringify(meta, null, 2);
  writeFileSync(tmpPath, content, "utf-8");
  if (existsSync(filePath)) {
    try { copyFileSync(filePath, bakPath); } catch { /* non-fatal */ }
  }
  renameSync(tmpPath, filePath);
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

  /**
   * Scan baseDir for installed build directories (b<number>-<commit>).
   * Returns builds sorted by build number descending (newest first).
   */
  listInstalledBuilds(): InstalledBuild[] {
    if (!existsSync(this.baseDir)) return [];

    const meta = readVersionMetadata(this.baseDir);

    // Resolve the current symlink target to detect active build
    let activeDir: string | null = null;
    const symlinkPath = join(this.baseDir, "current");
    try {
      activeDir = readlinkSync(symlinkPath); // e.g. "b4568-bc333d7"
    } catch { /* no symlink */ }

    const BUILD_DIR_RE = /^b(\d+)-([a-f0-9]+)$/;
    const entries = readdirSync(this.baseDir, { withFileTypes: true });
    const builds: InstalledBuild[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const match = entry.name.match(BUILD_DIR_RE);
      if (!match) continue;

      const buildNum = parseInt(match[1], 10);
      const commit = match[2];
      const dirPath = join(this.baseDir, entry.name);

      // Find matching version info from metadata for installedAt/asset
      let installedAt: string | null = null;
      let asset: string | null = null;
      if (meta?.current?.build === buildNum) {
        installedAt = meta.current.installedAt;
        asset = meta.current.asset;
      } else if (meta?.previous?.build === buildNum) {
        installedAt = meta.previous.installedAt;
        asset = meta.previous.asset;
      }

      // Get directory size (approximate — just count llama-server size)
      let sizeBytes: number | null = null;
      const foundBinary = findLlamaServerBinary(dirPath);
      try {
        if (foundBinary) sizeBytes = statSync(foundBinary).size;
      } catch { /* ignore */ }

      builds.push({
        build: buildNum,
        commit,
        dir: entry.name,
        active: entry.name === activeDir,
        installedAt,
        asset,
        sizeBytes,
      });
    }

    builds.sort((a, b) => b.build - a.build);
    return builds;
  }

  /**
   * Switch the active build by repointing the `current` symlink.
   * Stops and restarts llamaManager if it was running.
   */
  async switchBuild(buildNumber: number): Promise<void> {
    if (this._installing) {
      throw new Error("Update in progress — cannot switch");
    }

    const builds = this.listInstalledBuilds();
    const target = builds.find((b) => b.build === buildNumber);
    if (!target) {
      throw new Error(`Build b${buildNumber} not found on disk`);
    }
    if (target.active) {
      return; // Already active
    }

    const symlinkPath = join(this.baseDir, "current");
    const binaryPath = findLlamaServerBinary(join(this.baseDir, target.dir));
    if (!binaryPath) {
      throw new Error(`llama-server binary not found in ${target.dir}`);
    }

    this._installing = true;
    try {
      await this._switchInner(target, symlinkPath, binaryPath);
    } finally {
      this._installing = false;
    }
  }

  private async _switchInner(
    target: InstalledBuild,
    symlinkPath: string,
    discoveredBinaryPath: string,
  ): Promise<void> {
    const { llamaManager } = await import("./llamaManager.js");
    const wasRunning = llamaManager.status === "running";
    const meta = readVersionMetadata(this.baseDir);

    // Capture previous symlink target for rollback on start failure
    let previousDir: string | null = null;
    try { previousDir = readlinkSync(symlinkPath); } catch { /* none */ }

    if (wasRunning) {
      try { await llamaManager.stop(); } catch { /* best effort */ }
    }

    try { unlinkSync(symlinkPath); } catch { /* didn't exist */ }
    symlinkSync(target.dir, symlinkPath);

    // Build version info, preserving tag/asset from metadata when available
    const newCurrent: VersionInfo = {
      build: target.build,
      commit: target.commit,
      tag: "",
      installedAt: target.installedAt ?? new Date().toISOString(),
      asset: target.asset ?? "",
    };

    if (meta?.current?.build === target.build) {
      newCurrent.tag = meta.current.tag;
      newCurrent.installedAt = meta.current.installedAt;
      newCurrent.asset = meta.current.asset;
    } else if (meta?.previous?.build === target.build) {
      newCurrent.tag = meta.previous.tag;
      newCurrent.installedAt = meta.previous.installedAt;
      newCurrent.asset = meta.previous.asset;
    }

    writeVersionMetadata(this.baseDir, {
      current: newCurrent,
      previous: meta?.current ?? null,
      lastCheckAt: meta?.lastCheckAt ?? null,
    });

    // Use the discovered binary path (relative to build dir) via the current symlink
    const relPath = relative(join(this.baseDir, target.dir), discoveredBinaryPath);
    llamaManager.updateBinaryPath(join(this.baseDir, "current", relPath));

    if (wasRunning) {
      try {
        await llamaManager.start();
      } catch (startErr) {
        log.error(`switch to b${target.build} failed to start, reverting: ${getErrorMessage(startErr)}`);
        // Revert symlink to previous build
        if (previousDir) {
          try { unlinkSync(symlinkPath); } catch { /* ignore */ }
          symlinkSync(previousDir, symlinkPath);
          const prevBinary = findLlamaServerBinary(join(this.baseDir, previousDir));
          const prevRelPath = prevBinary ? relative(join(this.baseDir, previousDir), prevBinary) : "llama-server";
          llamaManager.updateBinaryPath(join(this.baseDir, "current", prevRelPath));
          // Restore metadata
          writeVersionMetadata(this.baseDir, {
            current: meta?.current ?? null,
            previous: meta?.previous ?? null,
            lastCheckAt: meta?.lastCheckAt ?? null,
          });
          try { await llamaManager.start(); } catch { /* best effort */ }
        }
        throw new Error(`Build b${target.build} failed to start: ${getErrorMessage(startErr)}`);
      }
    }

    log.info(`switched to build b${target.build}`);
  }

  /**
   * Delete an installed build from disk. Cannot delete the active build.
   */
  async deleteBuild(buildNumber: number): Promise<void> {
    const builds = this.listInstalledBuilds();
    const target = builds.find((b) => b.build === buildNumber);
    if (!target) {
      throw new Error(`Build b${buildNumber} not found on disk`);
    }
    if (target.active) {
      throw new Error("Cannot delete the active build");
    }

    const dirPath = join(this.baseDir, target.dir);
    rmSync(dirPath, { recursive: true, force: true });

    // If this was tracked as 'previous', clear it from metadata
    const meta = readVersionMetadata(this.baseDir);
    if (meta?.previous?.build === buildNumber) {
      writeVersionMetadata(this.baseDir, {
        current: meta.current,
        previous: null,
        lastCheckAt: meta.lastCheckAt,
      });
    }

    log.info(`deleted build b${buildNumber}`);
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const meta = readVersionMetadata(this.baseDir);

    // Cache check: skip GitHub if checked recently AND we have a managed binary.
    // When current is null (source build), always hit GitHub so the user can
    // see what's available and install the first managed binary.
    if (meta?.lastCheckAt && meta.current) {
      const elapsed = Date.now() - new Date(meta.lastCheckAt).getTime();
      if (elapsed < CHECK_CACHE_TTL_MS) {
        // Preserve prior live result if it found an update (don't overwrite
        // available: true with available: false within the TTL window)
        if (this._lastCheckResult) return this._lastCheckResult;
        // Fallback: return current as latest so frontend knows the check completed
        // (latest: null means "never checked" to the UI)
        const result: UpdateCheckResult = {
          available: false,
          current: meta.current,
          latest: {
            build: meta.current.build,
            commit: meta.current.commit,
            tag: meta.current.tag,
            publishedAt: meta.current.installedAt,
          },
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
      const proxy = getProxyForUrl(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`, "web");
      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`,
        {
          headers,
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          ...(proxy ? { proxy } : {}),
        } as RequestInit,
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
      let bestRelease: { build: number; commit: string; tag: string; publishedAt: string } | null = null;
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
          bestRelease = { build: parsed.build, commit: parsed.commit, tag: parsed.tag, publishedAt: parsed.publishedAt };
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

      // When no newer release found but we have a current build, return it as
      // latest so frontend knows the check completed (latest: null = "never checked")
      const latestForResponse = bestRelease ?? (meta?.current ? {
        build: meta.current.build,
        commit: meta.current.commit,
        tag: meta.current.tag,
        publishedAt: meta.current.installedAt,
      } : null);

      const result: UpdateCheckResult = {
        available,
        current: meta?.current ?? null,
        latest: latestForResponse,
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

      const tagProxy = getProxyForUrl(`https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${encodeURIComponent(tag)}`, "web");
      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${encodeURIComponent(tag)}`,
        { headers, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), ...(tagProxy ? { proxy: tagProxy } : {}) } as RequestInit,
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

    // 5. Verify ZIP integrity (check exit code only — unzip -t prints
    //    "No errors detected" on success, which contains the word "error")
    this.emit("extracting");
    const unzipTestProc = Bun.spawn(["unzip", "-t", zipPath], {
      stdout: "ignore",
      stderr: "pipe",
    });
    const unzipStderr = await new Response(unzipTestProc.stderr).text();
    const unzipTestExit = await unzipTestProc.exited;
    if (unzipTestExit !== 0) {
      rmSync(zipPath, { force: true });
      throw new Error(`ZIP integrity check failed (exit ${unzipTestExit}): ${unzipStderr.trim()}`);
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
    const binaryPath = findLlamaServerBinary(tmpDir);
    if (!binaryPath) {
      rmSync(tmpDir, { recursive: true, force: true });
      rmSync(zipPath, { force: true });
      throw new Error("llama-server binary not found in extracted archive");
    }
    // Compute path relative to build dir (e.g. "build/bin/llama-server")
    const binaryRelPath = relative(tmpDir, binaryPath);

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

    // 12. Rotate versions (retain old builds on disk for switching)
    const meta = readVersionMetadata(this.baseDir);
    const finalDir = join(this.baseDir, versionDir);
    const symlinkPath = join(this.baseDir, "current");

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
    const newBinaryPath = join(this.baseDir, "current", binaryRelPath);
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
          await this._rollbackInner();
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

    // Retain current build on disk for future switching (no deletion)

    writeVersionMetadata(this.baseDir, {
      current: meta.previous,
      previous: meta.current,
      lastCheckAt: meta.lastCheckAt,
    });

    const prevBinary = findLlamaServerBinary(join(this.baseDir, "current"));
    if (!prevBinary) {
      log.error("rollback: llama-server binary not found in previous build");
      return this.fallbackToSourceBuild(llamaManager);
    }
    llamaManager.updateBinaryPath(prevBinary);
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
