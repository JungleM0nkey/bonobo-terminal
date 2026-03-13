import {
  readFileSync, writeFileSync, existsSync, mkdirSync,
  renameSync, unlinkSync, symlinkSync, rmSync,
} from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { homedir } from "node:os";
import { getErrorMessage } from "../utils/errorMessage.js";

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

export interface BinaryVariant {
  backend: "cuda" | "vulkan" | "cpu";
  cudaVersion?: string;
  cudart: boolean;
  avx: string;
}

export interface AssetInfo {
  name: string;
  url: string;
  size: number;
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
const GITHUB_REPO = "Thireus/ik_llama.cpp";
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
// Variant detection
// ---------------------------------------------------------------------------

/** Parse LLAMA_BINARY_VARIANT env string into a BinaryVariant. */
function parseVariantString(str: string): BinaryVariant {
  const cudart = str.startsWith("cudart-");
  const rest = cudart ? str.slice("cudart-".length) : str;

  if (rest.startsWith("cuda-")) {
    const match = rest.match(/^cuda-([\d.]+)-x64-(.+)$/);
    if (match) {
      return { backend: "cuda", cudaVersion: match[1], cudart, avx: match[2] };
    }
  }

  if (rest.startsWith("vulkan-")) {
    const match = rest.match(/^vulkan-x64-(.+)$/);
    if (match) {
      return { backend: "vulkan", cudart: false, avx: match[1] };
    }
  }

  const cpuMatch = rest.match(/^x64-(.+)$/);
  if (cpuMatch) {
    return { backend: "cpu", cudart: false, avx: cpuMatch[1] };
  }

  throw new Error(`Cannot parse LLAMA_BINARY_VARIANT: "${str}"`);
}

/** Run a command and return trimmed stdout, or null on failure. */
async function runCmd(cmd: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    if (code !== 0) return null;
    return out.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Auto-detect the best binary variant for this system.
 */
export async function detectVariant(): Promise<BinaryVariant> {
  const envOverride = process.env.LLAMA_BINARY_VARIANT;
  if (envOverride) {
    return parseVariantString(envOverride);
  }

  let backend: "cuda" | "vulkan" | "cpu" = "cpu";
  let cudaVersion: string | undefined;
  let cudart = false;

  const nvidiaSmi = await runCmd(["nvidia-smi"]);
  if (nvidiaSmi) {
    backend = "cuda";
    const cudaMatch = nvidiaSmi.match(/CUDA Version:\s*([\d.]+)/);
    cudaVersion = cudaMatch?.[1];
    const nvcc = await runCmd(["which", "nvcc"]);
    cudart = !nvcc;
  } else {
    const vulkan = await runCmd(["vulkaninfo", "--summary"]);
    if (vulkan) {
      backend = "vulkan";
    }
  }

  const avx = await detectAvxLevel();
  return { backend, cudaVersion, cudart, avx };
}

/** Detect highest AVX level. Accepts optional flags string for testing. */
export async function detectAvxLevel(flagsOverride?: string): Promise<string> {
  let flags = flagsOverride ?? "";
  if (!flagsOverride) {
    try {
      const cpuinfo = readFileSync("/proc/cpuinfo", "utf-8");
      const flagsMatch = cpuinfo.match(/^flags\s*:\s*(.+)$/m);
      flags = flagsMatch?.[1] ?? "";
    } catch {
      return "avx2";
    }
  }

  const has = (flag: string) => new RegExp(`\\b${flag}\\b`).test(flags);

  const hasAvx512f = has("avx512f");
  const hasVnni = has("avx512_vnni");
  const hasVbmi2 = has("avx512_vbmi2");
  const hasBf16 = has("avx512_bf16") || has("avx_ne_convert");

  if (hasAvx512f && hasVnni && hasVbmi2 && hasBf16) return "avx512_vnni_vbmi_bf16";
  if (hasAvx512f && hasVnni && hasVbmi2) return "avx512_vnni_vbmi";
  if (hasAvx512f && hasVnni && hasBf16) return "avx512_vnni_bf16";
  if (hasAvx512f && hasVnni) return "avx512_vnni";
  if (hasAvx512f) return "avx512";
  return "avx2";
}

// ---------------------------------------------------------------------------
// GitHub release parsing
// ---------------------------------------------------------------------------

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubRelease {
  tag_name: string;
  assets: GitHubAsset[];
}

export function parseRelease(release: GitHubRelease): {
  build: number;
  commit: string;
  tag: string;
  assets: GitHubAsset[];
} {
  const match = release.tag_name.match(/ik_llama-main-b(\d+)-([a-f0-9]+)/);
  if (!match) {
    throw new Error(`Cannot parse release tag: "${release.tag_name}"`);
  }
  return {
    build: parseInt(match[1], 10),
    commit: match[2],
    tag: release.tag_name,
    assets: release.assets,
  };
}

export function matchAsset(
  variant: BinaryVariant,
  assets: GitHubAsset[],
): AssetInfo | null {
  for (const asset of assets) {
    if (!asset.name.endsWith(".zip")) continue;
    if (!asset.name.includes("bin-ubuntu")) continue;

    const isCudart = asset.name.includes("-cudart-");

    if (variant.backend === "cuda") {
      if (!asset.name.includes(`cuda-${variant.cudaVersion}`)) continue;
      if (variant.cudart !== isCudart) continue;
    } else if (variant.backend === "vulkan") {
      if (!asset.name.includes("-vulkan-")) continue;
    } else {
      if (asset.name.includes("cuda") || asset.name.includes("vulkan")) continue;
    }

    if (!asset.name.endsWith(`-${variant.avx}.zip`)) continue;

    return {
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// IkLlamaUpdater class
// ---------------------------------------------------------------------------

export class IkLlamaUpdater extends EventEmitter {
  readonly baseDir: string;
  private _lastCheckResult: UpdateCheckResult | null = null;
  private _installing = false;

  constructor(baseDir?: string) {
    super();
    this.baseDir = baseDir ?? process.env.LLAMA_BINARIES_DIR ?? DEFAULT_BINARIES_DIR;
  }

  get lastCheckResult(): UpdateCheckResult | null {
    return this._lastCheckResult;
  }

  getVersionMetadata(): VersionMetadata | null {
    return readVersionMetadata(this.baseDir);
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const meta = readVersionMetadata(this.baseDir);

    // Cache check: skip GitHub if checked recently
    if (meta?.lastCheckAt) {
      const elapsed = Date.now() - new Date(meta.lastCheckAt).getTime();
      if (elapsed < CHECK_CACHE_TTL_MS) {
        const result: UpdateCheckResult = {
          available: false,
          current: meta.current ?? null,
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

      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        {
          headers,
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        },
      );

      if (res.status === 403) {
        console.warn("[updater] GitHub API rate limited, skipping check");
        return { available: false, current: meta?.current ?? null, latest: null, asset: null };
      }

      if (!res.ok) {
        throw new Error(`GitHub API error: ${res.status}`);
      }

      const release = (await res.json()) as GitHubRelease;
      const parsed = parseRelease(release);

      // Update lastCheckAt
      const updatedMeta: VersionMetadata = {
        current: meta?.current ?? null,
        previous: meta?.previous ?? null,
        lastCheckAt: new Date().toISOString(),
      };
      writeVersionMetadata(this.baseDir, updatedMeta);

      // Compare builds
      const currentBuild = meta?.current?.build ?? 0;
      const available = parsed.build > currentBuild;

      let asset: AssetInfo | null = null;
      if (available) {
        const variant = await detectVariant();
        asset = matchAsset(variant, parsed.assets);
        this.emit("update-available", { build: parsed.build, commit: parsed.commit });
      }

      const result: UpdateCheckResult = {
        available,
        current: meta?.current ?? null,
        latest: { build: parsed.build, commit: parsed.commit, tag: parsed.tag },
        asset,
      };
      this._lastCheckResult = result;
      return result;
    } catch (err) {
      console.error("[updater] check failed:", getErrorMessage(err));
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
        throw new Error("No update available");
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
        console.warn("[updater] stop warning:", getErrorMessage(err));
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
        console.error("[updater] restart with new binary failed, rolling back:", getErrorMessage(startErr));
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
          console.warn(
            `[updater] Content-Length mismatch: expected ${expectedSize}, got ${contentLength}`,
          );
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
        console.error(`[updater] download attempt ${attempt}/${maxRetries} failed:`, getErrorMessage(err));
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
        console.error("[updater] previous binary also failed:", getErrorMessage(startErr));
        return this.fallbackToSourceBuild(llamaManager);
      }
    }
  }

  /** Fallback to source build at ~/ik_llama.cpp/build/bin/llama-server. */
  private async fallbackToSourceBuild(llamaManager: any): Promise<void> {
    const home = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir();
    const sourceBuild = join(home, "ik_llama.cpp/build/bin/llama-server");
    if (existsSync(sourceBuild)) {
      console.warn("[updater] falling back to source build:", sourceBuild);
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
