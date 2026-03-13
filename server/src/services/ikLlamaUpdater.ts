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
