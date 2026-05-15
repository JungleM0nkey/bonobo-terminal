/**
 * GitHub release parsing for ik_llama.cpp updates.
 *
 * Pure functions that parse GitHub API responses and match release assets
 * to a system's binary variant.
 *
 * Extracted from ikLlamaUpdater.ts for reuse.
 */

import type { BinaryVariant } from "./systemVariant.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AssetInfo {
  name: string;
  url: string;
  size: number;
}

export interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface GitHubRelease {
  tag_name: string;
  published_at: string;
  assets: GitHubAsset[];
  body: string;
}

// ---------------------------------------------------------------------------
// Release parsing
// ---------------------------------------------------------------------------

export function parseRelease(release: GitHubRelease): {
  build: number;
  commit: string;
  tag: string;
  publishedAt: string;
  assets: GitHubAsset[];
} {
  const match = release.tag_name.match(/(?:ik_llama-)?[\w._-]+-b(\d+)-([a-f0-9]+)/);
  if (!match) {
    throw new Error(`Cannot parse release tag: "${release.tag_name}"`);
  }
  return {
    build: parseInt(match[1], 10),
    commit: match[2],
    tag: release.tag_name,
    publishedAt: release.published_at ?? "",
    assets: release.assets,
  };
}

/** Parse `[major, minor]` from a "X.Y" string, or null if malformed. */
function parseCudaVersion(s: string | undefined): [number, number] | null {
  if (!s) return null;
  const m = s.match(/^(\d+)\.(\d+)$/);
  if (!m) return null;
  return [parseInt(m[1], 10), parseInt(m[2], 10)];
}

/** Compare two [major, minor] versions: <0 if a<b, 0 if equal, >0 if a>b. */
function cmpCuda(a: [number, number], b: [number, number]): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

export function matchAsset(
  variant: BinaryVariant,
  assets: GitHubAsset[],
): AssetInfo | null {
  // For CUDA, the driver's reported CUDA version is a *ceiling*, not an exact
  // match. nvidia-smi "CUDA Version: 13.2" means the driver supports CUDA
  // toolkit up to 13.2 — older builds (12.8, 13.1) run fine. Upstream release
  // matrices drop minor versions over time, so exact-match would silently
  // strand the updater on the last release that happened to ship our version.
  // Walk all candidates and pick the highest cuda version that is <= variant.
  const variantCuda = variant.backend === "cuda"
    ? parseCudaVersion(variant.cudaVersion)
    : null;

  let bestCuda: [number, number] | null = null;
  let bestAsset: GitHubAsset | null = null;

  for (const asset of assets) {
    if (!asset.name.endsWith(".zip")) continue;
    if (!asset.name.includes("bin-ubuntu")) continue;

    const isCudart = asset.name.includes("-cudart-");

    if (variant.backend === "cuda") {
      const m = asset.name.match(/cuda-(\d+\.\d+)/);
      if (!m) continue;
      if (variant.cudart !== isCudart) continue;

      const assetCuda = parseCudaVersion(m[1]);
      if (!assetCuda || !variantCuda) continue;
      if (cmpCuda(assetCuda, variantCuda) > 0) continue;

      if (!asset.name.endsWith(`-${variant.avx}.zip`)) continue;

      if (!bestCuda || cmpCuda(assetCuda, bestCuda) > 0) {
        bestCuda = assetCuda;
        bestAsset = asset;
      }
      continue;
    }

    if (variant.backend === "vulkan") {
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

  if (bestAsset) {
    return {
      name: bestAsset.name,
      url: bestAsset.browser_download_url,
      size: bestAsset.size,
    };
  }

  return null;
}
