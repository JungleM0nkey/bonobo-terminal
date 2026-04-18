/**
 * Unit tests for GitHub release parsing and asset matching.
 */
import { describe, it, expect } from "bun:test";
import {
  parseRelease,
  matchAsset,
  type GitHubRelease,
  type GitHubAsset,
} from "../../utils/githubRelease.js";
import type { BinaryVariant } from "../../utils/systemVariant.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeAsset(name: string, size = 100_000_000): GitHubAsset {
  return {
    name,
    browser_download_url: `https://github.com/example/releases/download/v1/${name}`,
    size,
  };
}

/** A realistic set of release assets mirroring ik_llama.cpp naming. */
const SAMPLE_ASSETS: GitHubAsset[] = [
  makeAsset("ik_llama-b5678-bin-ubuntu-x64-avx2.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-x64-avx512.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-cuda-12.8-x64-avx2.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-cuda-12.8-x64-avx512.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-cudart-cuda-12.8-x64-avx512.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-vulkan-x64-avx2.zip"),
  makeAsset("ik_llama-b5678-bin-ubuntu-vulkan-x64-avx512.zip"),
  makeAsset("ik_llama-b5678-bin-windows-cuda-12.8-x64-avx2.zip"),
  makeAsset("ik_llama-b5678-src.tar.gz"),
  makeAsset("SHA256SUMS.txt", 1024),
];

// ---------------------------------------------------------------------------
// parseRelease
// ---------------------------------------------------------------------------

describe("parseRelease", () => {
  it("parses a standard release tag", () => {
    const release: GitHubRelease = {
      tag_name: "ik_llama-v1.0.0-b5678-abc1234",
      published_at: "2026-04-01T00:00:00Z",
      assets: SAMPLE_ASSETS,
      body: "",
    };

    const parsed = parseRelease(release);
    expect(parsed.build).toBe(5678);
    expect(parsed.commit).toBe("abc1234");
    expect(parsed.tag).toBe("ik_llama-v1.0.0-b5678-abc1234");
    expect(parsed.assets).toBe(release.assets);
  });

  it("parses a tag with different prefix format", () => {
    const release: GitHubRelease = {
      tag_name: "v2.3.1-b999-deadbeef",
      published_at: "2026-04-01T00:00:00Z",
      assets: [],
      body: "",
    };

    const parsed = parseRelease(release);
    expect(parsed.build).toBe(999);
    expect(parsed.commit).toBe("deadbeef");
  });

  it("throws on unparseable tag", () => {
    const release: GitHubRelease = {
      tag_name: "not-a-valid-tag",
      published_at: "2026-04-01T00:00:00Z",
      assets: [],
      body: "",
    };

    expect(() => parseRelease(release)).toThrow("Cannot parse release tag");
  });

  it("throws on tag missing build number", () => {
    const release: GitHubRelease = {
      tag_name: "ik_llama-v1.0.0-abc1234",
      published_at: "2026-04-01T00:00:00Z",
      assets: [],
      body: "",
    };

    expect(() => parseRelease(release)).toThrow("Cannot parse release tag");
  });
});

// ---------------------------------------------------------------------------
// matchAsset
// ---------------------------------------------------------------------------

describe("matchAsset", () => {
  // ---- CUDA variants -------------------------------------------------------

  it("matches CUDA variant without cudart", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-cuda-12.8-x64-avx512.zip");
    expect(result!.url).toContain("github.com");
    expect(result!.size).toBe(100_000_000);
  });

  it("matches CUDA variant with cudart", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: true,
      avx: "avx512",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-cudart-cuda-12.8-x64-avx512.zip");
  });

  it("matches CUDA variant with avx2", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx2",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-cuda-12.8-x64-avx2.zip");
  });

  it("returns null for CUDA variant with wrong CUDA version", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "11.8",
      cudart: false,
      avx: "avx512",
    };

    expect(matchAsset(variant, SAMPLE_ASSETS)).toBeNull();
  });

  it("rejects cudart asset when variant.cudart is false", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512",
    };

    // Only cudart asset available for this avx level
    const cudartOnly = [
      makeAsset("ik_llama-b5678-bin-ubuntu-cudart-cuda-12.8-x64-avx512.zip"),
    ];

    // Should not match because variant wants non-cudart
    // Actually the non-cudart asset is also present in SAMPLE_ASSETS — use restricted set
    expect(matchAsset(variant, cudartOnly)).toBeNull();
  });

  // ---- Vulkan variants -----------------------------------------------------

  it("matches Vulkan variant", () => {
    const variant: BinaryVariant = {
      backend: "vulkan",
      cudart: false,
      avx: "avx2",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-vulkan-x64-avx2.zip");
  });

  it("matches Vulkan variant with avx512", () => {
    const variant: BinaryVariant = {
      backend: "vulkan",
      cudart: false,
      avx: "avx512",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-vulkan-x64-avx512.zip");
  });

  // ---- CPU variants --------------------------------------------------------

  it("matches CPU-only variant with avx2", () => {
    const variant: BinaryVariant = {
      backend: "cpu",
      cudart: false,
      avx: "avx2",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-x64-avx2.zip");
  });

  it("CPU variant does not match CUDA or Vulkan assets", () => {
    const variant: BinaryVariant = {
      backend: "cpu",
      cudart: false,
      avx: "avx512",
    };

    const result = matchAsset(variant, SAMPLE_ASSETS);
    expect(result).not.toBeNull();
    // Must be the CPU-only asset, not cuda or vulkan
    expect(result!.name).not.toContain("cuda");
    expect(result!.name).not.toContain("vulkan");
    expect(result!.name).toBe("ik_llama-b5678-bin-ubuntu-x64-avx512.zip");
  });

  // ---- No match cases ------------------------------------------------------

  it("returns null for empty assets array", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512",
    };

    expect(matchAsset(variant, [])).toBeNull();
  });

  it("returns null when avx level does not match any asset", () => {
    const variant: BinaryVariant = {
      backend: "cpu",
      cudart: false,
      avx: "avx512_vnni_vbmi_bf16",
    };

    expect(matchAsset(variant, SAMPLE_ASSETS)).toBeNull();
  });

  it("skips non-zip assets", () => {
    const variant: BinaryVariant = {
      backend: "cpu",
      cudart: false,
      avx: "avx2",
    };

    // Only non-zip assets
    const tarOnly = [
      makeAsset("ik_llama-b5678-bin-ubuntu-x64-avx2.tar.gz"),
    ];

    expect(matchAsset(variant, tarOnly)).toBeNull();
  });

  it("skips non-ubuntu assets (windows)", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx2",
    };

    // Only windows asset
    const windowsOnly = [
      makeAsset("ik_llama-b5678-bin-windows-cuda-12.8-x64-avx2.zip"),
    ];

    expect(matchAsset(variant, windowsOnly)).toBeNull();
  });
});
