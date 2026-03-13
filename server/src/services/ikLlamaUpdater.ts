import {
  readFileSync, writeFileSync, existsSync, mkdirSync,
  renameSync, unlinkSync, symlinkSync, rmSync,
} from "node:fs";
import { join } from "node:path";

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
    await proc.exited;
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
