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
