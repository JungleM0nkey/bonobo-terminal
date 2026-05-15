import {
  existsSync, mkdirSync, rmSync, symlinkSync, unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { detectVariant, runCmd } from "../../../utils/systemVariant.js";
import { parseRelease, matchAsset } from "../../../utils/githubRelease.js";
import type { AssetInfo, GitHubRelease } from "../../../utils/githubRelease.js";
import { USER_DATA_DIR } from "../../../config/paths.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";
import { BuildManager } from "./buildManager.js";
import {
  readVersionMetadata, writeVersionMetadata, summarizeNotes,
  type UpdateCheckResult, type VersionInfo, type VersionMetadata, type InstalledBuild,
} from "./versionMetadata.js";
import { checkDiskSpace } from "./download.js";
import { extractAndVerifyZip, findLlamaServerBinary } from "./installer.js";
import { downloadCoordinator } from "../../downloadCoordinator/index.js";
import type { DownloadEntry } from "../../downloadCoordinator/types.js";

// Back-compat re-exports so existing consumers (and tests) can import from this
// module. Splits inside updater/ shouldn't ripple out to routes/, tools/, etc.
export {
  readVersionMetadata, writeVersionMetadata, summarizeNotes,
} from "./versionMetadata.js";
export type {
  VersionInfo, VersionMetadata, UpdateCheckResult, InstalledBuild,
} from "./versionMetadata.js";
export { detectVariant, detectAvxLevel, parseVariantString } from "../../../utils/systemVariant.js";
export type { BinaryVariant } from "../../../utils/systemVariant.js";
export { parseRelease, matchAsset } from "../../../utils/githubRelease.js";
export type { AssetInfo } from "../../../utils/githubRelease.js";
export { detectSourceBuild } from "./sourceBuild.js";
export type { SourceBuildInfo } from "./sourceBuild.js";

const log = createLogger("updater");

export const GITHUB_REPO = "Thireus/ik_llama.cpp";

const CHECK_CACHE_TTL_MS = 60 * 60 * 1000;
const CHECK_TIMEOUT_MS = 10_000;
const DEFAULT_BINARIES_DIR = join(USER_DATA_DIR, "binaries/ik_llama");
const DRAIN_PAUSE_MS = 5_000;

export interface InstallProgress {
  phase: "idle" | "checking" | "downloading" | "extracting" | "installing" | "complete" | "error";
  percent: number;
  error: string | null;
}

export class IkLlamaUpdater extends EventEmitter {
  readonly baseDir: string;
  readonly builds: BuildManager;
  private _lastCheckResult: UpdateCheckResult | null = null;
  private _installing = false;
  private _progress: InstallProgress = { phase: "idle", percent: 0, error: null };

  constructor(baseDir?: string) {
    super();
    this.baseDir = baseDir ?? process.env.LLAMA_BINARIES_DIR ?? DEFAULT_BINARIES_DIR;
    this.builds = new BuildManager(
      this.baseDir,
      async () => {
        const { llamaManager } = await import("../process/llamaManager.js");
        return llamaManager;
      },
    );

    this.on("checking", () => { this._progress = { phase: "checking", percent: 0, error: null }; });
    this.on("downloading", (data: any) => { this._progress = { phase: "downloading", percent: data?.percent ?? 0, error: null }; });
    this.on("extracting", () => { this._progress = { phase: "extracting", percent: 0, error: null }; });
    this.on("installing", () => { this._progress = { phase: "installing", percent: 0, error: null }; });
    this.on("complete", () => { this._progress = { phase: "complete", percent: 100, error: null }; });
    this.on("error", (data: any) => { this._progress = { phase: "error", percent: 0, error: data?.message ?? "Unknown error" }; });
  }

  get lastCheckResult(): UpdateCheckResult | null { return this._lastCheckResult; }
  get installProgress(): InstallProgress { return this._progress; }

  getVersionMetadata(): VersionMetadata | null {
    return readVersionMetadata(this.baseDir);
  }

  // ------------- Build management — delegated to BuildManager -------------

  listInstalledBuilds(): InstalledBuild[] {
    return this.builds.listInstalledBuilds();
  }

  async switchBuild(buildNumber: number): Promise<void> {
    this._installing = true;
    try {
      await this.builds.switchBuild(buildNumber, false);
    } finally {
      this._installing = false;
    }
  }

  async deleteBuild(buildNumber: number): Promise<void> {
    return this.builds.deleteBuild(buildNumber);
  }

  // ------------- Update check -------------

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const meta = readVersionMetadata(this.baseDir);

    // Skip GitHub when we recently checked AND have a managed binary. When
    // current is null (source build), always hit GitHub so the user can install
    // their first managed binary.
    if (meta?.lastCheckAt && meta.current) {
      const elapsed = Date.now() - new Date(meta.lastCheckAt).getTime();
      if (elapsed < CHECK_CACHE_TTL_MS) {
        if (this._lastCheckResult) return this._lastCheckResult;
        const result: UpdateCheckResult = {
          available: false,
          current: meta.current,
          latest: {
            build: meta.current.build,
            commit: meta.current.commit,
            tag: meta.current.tag,
            publishedAt: meta.current.installedAt,
            releaseNotes: null,
          },
          asset: null,
        };
        this._lastCheckResult = result;
        return result;
      }
    }

    this.emit("checking");

    try {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      const token = process.env.GITHUB_TOKEN;
      if (token) headers.Authorization = `Bearer ${token}`;

      // Scan the latest 10 releases (not /latest) — feature-branch releases often
      // omit variant-specific assets, so we pick the highest build number that
      // still has a matching asset for this system.
      const url = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`;
      const proxy = getProxyForUrl(url, "web");
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        ...(proxy ? { proxy } : {}),
      } as RequestInit);

      if (res.status === 403) {
        log.warn("GitHub API rate limited, skipping check");
        return { available: false, current: meta?.current ?? null, latest: null, asset: null };
      }
      if (!res.ok) throw new Error(`GitHub API error: ${res.status}`);

      const releases = (await res.json()) as GitHubRelease[];
      const variant = await detectVariant();
      const currentBuild = meta?.current?.build ?? 0;

      let bestRelease: { build: number; commit: string; tag: string; publishedAt: string; releaseNotes: string | null } | null = null;
      let bestAsset: AssetInfo | null = null;
      let newerScanned = 0;

      for (const release of releases) {
        let parsed: ReturnType<typeof parseRelease>;
        try {
          parsed = parseRelease(release);
        } catch {
          continue;
        }
        if (parsed.build <= currentBuild) continue;
        newerScanned++;

        const asset = matchAsset(variant, parsed.assets);
        if (asset && (!bestRelease || parsed.build > bestRelease.build)) {
          const releaseUrl = `https://github.com/${GITHUB_REPO}/releases/tag/${encodeURIComponent(parsed.tag)}`;
          bestRelease = {
            build: parsed.build,
            commit: parsed.commit,
            tag: parsed.tag,
            publishedAt: parsed.publishedAt,
            releaseNotes: release.body ? summarizeNotes(release.body, releaseUrl) : null,
          };
          bestAsset = asset;
        }
      }

      // Surface the silent-stall case: newer releases exist but none ship an
      // asset matching this host's variant. Without this log, an upstream
      // matrix change (e.g. dropping cuda-13.2 builds) leaves the updater
      // returning "no updates" indefinitely with zero diagnostic trail.
      if (!bestRelease && newerScanned > 0) {
        const variantStr = variant.backend === "cuda"
          ? `cuda-${variant.cudaVersion}${variant.cudart ? "-cudart" : ""}-${variant.avx}`
          : `${variant.backend}-${variant.avx}`;
        log.warn(
          `no asset matches variant ${variantStr} across ${newerScanned} newer release(s); ` +
          `upstream may have dropped this variant`,
        );
      }

      writeVersionMetadata(this.baseDir, {
        current: meta?.current ?? null,
        previous: meta?.previous ?? null,
        lastCheckAt: new Date().toISOString(),
      });

      const available = bestRelease !== null;
      if (available) {
        this.emit("update-available", { build: bestRelease!.build, commit: bestRelease!.commit });
      }

      // When no newer release found but a managed build exists, return current
      // as latest so the UI knows the check completed (latest: null = "never
      // checked").
      const latestForResponse = bestRelease ?? (meta?.current ? {
        build: meta.current.build,
        commit: meta.current.commit,
        tag: meta.current.tag,
        publishedAt: meta.current.installedAt,
        releaseNotes: null,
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

  // ------------- Install (mutex with rollback) -------------

  async install(tag?: string): Promise<void> {
    if (this._installing) throw new Error("Update already in progress");
    if (process.env.LLAMA_BINARY) {
      throw new Error(
        "Managed updates disabled: LLAMA_BINARY is set. Unset it to use managed binary updates.",
      );
    }

    this._installing = true;
    try {
      await this._installInner(tag);
    } catch (err) {
      // _installInner emits "error" itself on rollback paths; this fires only
      // for unhandled throws (no update, download fail, etc.) so progress UI
      // sees the terminal state.
      this.emit("error", { message: getErrorMessage(err) });
      throw err;
    } finally {
      this._installing = false;
    }
  }

  private async _installInner(tag?: string): Promise<void> {
    let releaseInfo: { build: number; commit: string; tag: string };
    let asset: AssetInfo;

    if (tag) {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      const url = `https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${encodeURIComponent(tag)}`;
      const proxy = getProxyForUrl(url, "web");
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        ...(proxy ? { proxy } : {}),
      } as RequestInit);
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

    const { buildDir, binaryRelPath, zipPath } = await this._prepareBuild(releaseInfo, asset);
    await this._activateBuild(buildDir, binaryRelPath, zipPath, releaseInfo, asset);
  }

  /**
   * Phase 1 — download, extract, verify. Runs without affecting the running
   * llama-server, so taking seconds here is fine.
   */
  private async _prepareBuild(
    releaseInfo: { build: number; commit: string; tag: string },
    asset: AssetInfo,
  ): Promise<{ buildDir: string; binaryRelPath: string; zipPath: string }> {
    mkdirSync(this.baseDir, { recursive: true });

    const unzipCheck = await runCmd(["which", "unzip"]);
    if (!unzipCheck) throw new Error("unzip not found -- install it: sudo apt install unzip");

    await checkDiskSpace(this.baseDir, asset.size);

    this.emit("downloading", { asset: asset.name, size: asset.size });

    // Route through DownloadCoordinator so the asset shows up in the
    // Downloads tab with live progress alongside everything else. The
    // updater's download lands in the coordinator's downloadDir; we move
    // it to baseDir before extracting so existing path conventions hold.
    const group = downloadCoordinator.createGroup({
      kind: "ikllama-update",
      meta: {
        build: releaseInfo.build,
        commit: releaseInfo.commit,
        tag: releaseInfo.tag,
        primaryFilename: asset.name,
      },
    });

    const entry = await downloadCoordinator.startManagedDownload({
      url: asset.url,
      filename: asset.name,
      source: "ikllama-updater",
      groupId: group.id,
    });

    // Bridge per-member progress events to the legacy "downloading" payload
    // shape so consumers (LlamaUpdatesPanel SSE) keep working unchanged.
    const onUpdate = (id: string, e: DownloadEntry): void => {
      if (id !== entry.id) return;
      this.emit("downloading", {
        downloaded: e.downloaded,
        total: e.total || asset.size,
        percent: e.percent,
      });
    };
    downloadCoordinator.on("update", onUpdate);

    let completedEntry: DownloadEntry;
    try {
      completedEntry = await downloadCoordinator.waitForCompletion(entry.id);
    } finally {
      downloadCoordinator.off("update", onUpdate);
    }

    const zipPath = completedEntry.destPath;

    this.emit("extracting");
    const versionDir = `b${releaseInfo.build}-${releaseInfo.commit}`;
    const { buildDir, binaryRelPath } = await extractAndVerifyZip(this.baseDir, zipPath, versionDir);

    return { buildDir, binaryRelPath, zipPath };
  }

  /**
   * Phase 2 — drain, stop, rotate symlink, write metadata, restart. This is
   * the dangerous phase that causes brief downtime; rolls back on start
   * failure.
   */
  private async _activateBuild(
    buildDir: string,
    binaryRelPath: string,
    zipPath: string,
    releaseInfo: { build: number; commit: string; tag: string },
    asset: AssetInfo,
  ): Promise<void> {
    this.emit("installing");

    const { llamaManager } = await import("../process/llamaManager.js");
    const wasRunning = llamaManager.status === "running";
    if (wasRunning) {
      llamaManager.setDraining(true);
      await new Promise<void>((resolve) => setTimeout(resolve, DRAIN_PAUSE_MS));
      try {
        await llamaManager.stop();
      } catch (err) {
        log.warn(`stop warning: ${getErrorMessage(err)}`);
      }
    }

    // Rotate symlink (retain old builds for switching)
    const meta = readVersionMetadata(this.baseDir);
    const symlinkPath = join(this.baseDir, "current");
    try { unlinkSync(symlinkPath); } catch { /* didn't exist */ }
    symlinkSync(buildDir, symlinkPath);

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

    const newBinaryPath = join(this.baseDir, "current", binaryRelPath);
    llamaManager.updateBinaryPath(newBinaryPath);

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
      }
    } else {
      llamaManager.setDraining(false);
      this.emit("complete", { build: releaseInfo.build });
    }
  }

  // ------------- Rollback (mutex with install) -------------

  async rollback(): Promise<void> {
    if (this._installing) throw new Error("Update in progress — cannot rollback");
    this._installing = true;
    try {
      await this._rollbackInner();
    } finally {
      this._installing = false;
    }
  }

  private async _rollbackInner(): Promise<void> {
    const meta = readVersionMetadata(this.baseDir);
    const { llamaManager } = await import("../process/llamaManager.js");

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

export const ikLlamaUpdater = new IkLlamaUpdater();
