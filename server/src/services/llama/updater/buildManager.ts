/**
 * Build inventory management for ik_llama.cpp managed binaries.
 *
 * Extracted from IkLlamaUpdater to separate the build lifecycle concern
 * (list / switch / delete installed builds) from the update check and
 * download concern.
 */

import {
  existsSync, readdirSync, statSync, readlinkSync,
  unlinkSync, symlinkSync, rmSync,
} from "node:fs";
import { join, relative } from "node:path";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { findBinaryInDir } from "../../../utils/findBinary.js";
import {
  readVersionMetadata, writeVersionMetadata,
  type VersionInfo, type InstalledBuild,
} from "./ikLlamaUpdater.js";

const log = createLogger("build-mgr");

const BUILD_DIR_RE = /^b(\d+)-([a-f0-9]+)$/;

/** Find llama-server binary in a build directory, searching up to 3 levels deep. */
function findLlamaServerBinary(buildDir: string): string | null {
  return findBinaryInDir(buildDir, "llama-server", 3);
}

// ---------------------------------------------------------------------------
// LlamaManager subset interface — only what BuildManager needs
// ---------------------------------------------------------------------------

export interface LlamaManagerLike {
  readonly status: string;
  stop(): Promise<void>;
  start(): Promise<void>;
  updateBinaryPath(newPath: string): void;
  setDraining(value: boolean): void;
}

// ---------------------------------------------------------------------------
// BuildManager
// ---------------------------------------------------------------------------

export class BuildManager {
  constructor(
    private readonly baseDir: string,
    private readonly getLlamaManager: () => Promise<LlamaManagerLike>,
  ) {}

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

      // Get directory size (approximate -- just count llama-server size)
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
  async switchBuild(buildNumber: number, isInstalling: boolean): Promise<void> {
    if (isInstalling) {
      throw new Error("Update in progress -- cannot switch");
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

    await this._switchInner(target, symlinkPath, binaryPath);
  }

  private async _switchInner(
    target: InstalledBuild,
    symlinkPath: string,
    discoveredBinaryPath: string,
  ): Promise<void> {
    const llamaManager = await this.getLlamaManager();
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
}
