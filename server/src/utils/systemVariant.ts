/**
 * System variant detection for ik_llama.cpp binary selection.
 *
 * Pure functions that detect CUDA version, AVX capabilities, and Vulkan support
 * to determine the correct binary variant for the current system.
 *
 * Extracted from ikLlamaUpdater.ts for reuse.
 */

import { readFileSync } from "node:fs";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BinaryVariant {
  backend: "cuda" | "vulkan" | "cpu";
  cudaVersion?: string;
  cudart: boolean;
  avx: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run a command and return trimmed stdout, or null on failure. */
export async function runCmd(cmd: string[]): Promise<string | null> {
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

// ---------------------------------------------------------------------------
// Variant detection
// ---------------------------------------------------------------------------

/** Parse LLAMA_BINARY_VARIANT env string into a BinaryVariant. */
export function parseVariantString(str: string): BinaryVariant {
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
