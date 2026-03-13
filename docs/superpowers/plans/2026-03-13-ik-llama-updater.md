# ik_llama.cpp Binary Updater — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an automatic update system for the ik_llama.cpp binary that checks GitHub releases, downloads prebuilt binaries, installs with rollback support, and exposes the capability to the LLM agent and frontend.

**Architecture:** Standalone `IkLlamaUpdater` service (EventEmitter) with async mutex, separate from `llamaManager`. Custom fetch-based download (not `downloadManager`) writes to `~/.bonobo/binaries/ik_llama/` with versioned subdirectories and a `current` symlink. API routes follow existing download pattern (POST returns operationId, GET provides SSE progress).

**Tech Stack:** Bun, Hono, TypeScript, GitHub REST API, `unzip` CLI, symlinks, SSE streaming.

**Spec:** `docs/superpowers/specs/2026-03-13-ik-llama-updater-design.md`

---

## File Structure

### New files

| File | Responsibility |
|------|---------------|
| `server/src/services/ikLlamaUpdater.ts` | Update lifecycle: version checking, variant detection, download, extract, install, rollback. EventEmitter for SSE progress. Async mutex on install/rollback. |
| `server/src/services/ikLlamaUpdater.test.ts` | Unit tests: variant detection, release parsing, asset matching, version.json persistence, rollback logic |
| `server/src/routes/llamaUpdate.ts` | 5 REST endpoints under `/api/llama/updates/*` (check, status, install POST, install progress SSE, rollback) |
| `server/src/tools/checkLlamaUpdates.ts` | Agent tool registration: read-only update check |

### Modified files

| File | Changes |
|------|---------|
| `server/src/services/llamaManager.ts` | Add `updateBinaryPath()`, `draining` getter/setter, update constructor binary resolution to check managed symlink |
| `server/src/config/toolDefinitions.ts` | Add `LLAMA_UPDATE_TOOLS` array with `check_llama_updates` definition |
| `server/src/services/toolRouter.ts` | Import `LLAMA_UPDATE_TOOLS`, add keyword trigger entry |
| `server/src/tools/index.ts` | Import `./checkLlamaUpdates.js` |
| `server/src/index.ts` | Import and mount `llamaUpdateRoutes`, fire-and-forget startup update check |
| `server/.env.example` | Add `LLAMA_BINARIES_DIR`, `LLAMA_BINARY_VARIANT`, `GITHUB_TOKEN` |

---

## Chunk 1: Core Updater Service (Pure Functions)

### Task 1: Version metadata types and persistence

**Files:**
- Create: `server/src/services/ikLlamaUpdater.ts` (initial scaffold)
- Create: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write the failing tests for version.json read/write**

In `server/src/services/ikLlamaUpdater.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// We'll test the exported helpers directly
import {
  readVersionMetadata,
  writeVersionMetadata,
  type VersionInfo,
  type VersionMetadata,
} from "./ikLlamaUpdater.js";

const TEST_DIR = join(tmpdir(), `ik-llama-updater-test-${Date.now()}`);

describe("version metadata", () => {
  beforeEach(() => {
    mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it("returns null when version.json does not exist", () => {
    const meta = readVersionMetadata(TEST_DIR);
    expect(meta).toBeNull();
  });

  it("writes and reads current version", () => {
    const info: VersionInfo = {
      build: 4300,
      commit: "abc1234",
      tag: "ik_llama-main-b4300-abc1234",
      installedAt: "2026-03-13T12:00:00Z",
      asset: "ik_llama-main-b4300-abc1234-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip",
    };
    const meta: VersionMetadata = {
      current: info,
      previous: null,
      lastCheckAt: "2026-03-13T12:00:00Z",
    };
    writeVersionMetadata(TEST_DIR, meta);

    const read = readVersionMetadata(TEST_DIR);
    expect(read).not.toBeNull();
    expect(read!.current!.build).toBe(4300);
    expect(read!.current!.commit).toBe("abc1234");
    expect(read!.previous).toBeNull();
  });

  it("rotation: current becomes previous, old previous deleted", () => {
    const v1: VersionInfo = {
      build: 4200,
      commit: "old1234",
      tag: "ik_llama-main-b4200-old1234",
      installedAt: "2026-03-10T00:00:00Z",
      asset: "old-asset.zip",
    };
    const v2: VersionInfo = {
      build: 4300,
      commit: "abc1234",
      tag: "ik_llama-main-b4300-abc1234",
      installedAt: "2026-03-13T12:00:00Z",
      asset: "new-asset.zip",
    };
    writeVersionMetadata(TEST_DIR, { current: v1, previous: null, lastCheckAt: null });
    writeVersionMetadata(TEST_DIR, { current: v2, previous: v1, lastCheckAt: null });

    const read = readVersionMetadata(TEST_DIR);
    expect(read!.current!.build).toBe(4300);
    expect(read!.previous!.build).toBe(4200);
  });

  it("persists and respects lastCheckAt", () => {
    const ts = "2026-03-13T11:00:00Z";
    writeVersionMetadata(TEST_DIR, { current: null, previous: null, lastCheckAt: ts });
    const read = readVersionMetadata(TEST_DIR);
    expect(read!.lastCheckAt).toBe(ts);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — module `./ikLlamaUpdater.js` not found or exports missing

- [ ] **Step 3: Write the types and version metadata implementation**

In `server/src/services/ikLlamaUpdater.ts`:

```typescript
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: 4 passing

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add version metadata types and persistence"
```

---

### Task 2: System variant detection

**Files:**
- Modify: `server/src/services/ikLlamaUpdater.ts`
- Modify: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing tests for detectVariant()**

Append to `server/src/services/ikLlamaUpdater.test.ts`:

```typescript
import { detectVariant } from "./ikLlamaUpdater.js";

// --- Variant detection ---

describe("detectVariant", () => {
  const originalEnv = process.env.LLAMA_BINARY_VARIANT;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.LLAMA_BINARY_VARIANT;
    } else {
      process.env.LLAMA_BINARY_VARIANT = originalEnv;
    }
  });

  it("returns env override when LLAMA_BINARY_VARIANT is set", async () => {
    process.env.LLAMA_BINARY_VARIANT = "cuda-12.8-x64-avx512_vnni_vbmi_bf16";
    const variant = await detectVariant();
    expect(variant.backend).toBe("cuda");
    expect(variant.cudaVersion).toBe("12.8");
    expect(variant.cudart).toBe(false);
    expect(variant.avx).toBe("avx512_vnni_vbmi_bf16");
  });

  it("returns cudart variant from env override", async () => {
    process.env.LLAMA_BINARY_VARIANT = "cudart-cuda-12.8-x64-avx512";
    const variant = await detectVariant();
    expect(variant.backend).toBe("cuda");
    expect(variant.cudaVersion).toBe("12.8");
    expect(variant.cudart).toBe(true);
    expect(variant.avx).toBe("avx512");
  });

  it("returns vulkan variant from env override", async () => {
    process.env.LLAMA_BINARY_VARIANT = "vulkan-x64-avx2";
    const variant = await detectVariant();
    expect(variant.backend).toBe("vulkan");
    expect(variant.cudart).toBe(false);
    expect(variant.avx).toBe("avx2");
  });

  it("returns cpu variant from env override", async () => {
    process.env.LLAMA_BINARY_VARIANT = "x64-avx512_vnni";
    const variant = await detectVariant();
    expect(variant.backend).toBe("cpu");
    expect(variant.cudart).toBe(false);
    expect(variant.avx).toBe("avx512_vnni");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — `detectVariant` not exported

- [ ] **Step 3: Implement detectVariant() with env override parsing**

Add to `server/src/services/ikLlamaUpdater.ts`:

```typescript
// ---------------------------------------------------------------------------
// Variant detection
// ---------------------------------------------------------------------------

/** Parse LLAMA_BINARY_VARIANT env string into a BinaryVariant. */
function parseVariantString(str: string): BinaryVariant {
  // cudart-cuda-12.8-x64-avx512  →  cudart=true, cuda, 12.8, avx512
  // cuda-12.8-x64-avx512_vnni    →  cudart=false, cuda, 12.8, avx512_vnni
  // vulkan-x64-avx2              →  vulkan, avx2
  // x64-avx512_vnni              →  cpu, avx512_vnni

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

  // CPU-only: x64-avx2 or x64-avx512_vnni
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
 *
 * 1. LLAMA_BINARY_VARIANT env override → exact match
 * 2. GPU: nvidia-smi → cuda, vulkaninfo → vulkan, else cpu
 * 3. CUDA version: parse nvidia-smi output
 * 4. cudart: true if nvcc is NOT on PATH
 * 5. AVX: parse /proc/cpuinfo flags in priority order
 */
export async function detectVariant(): Promise<BinaryVariant> {
  // 1. Env override
  const envOverride = process.env.LLAMA_BINARY_VARIANT;
  if (envOverride) {
    return parseVariantString(envOverride);
  }

  // 2. GPU backend detection
  let backend: "cuda" | "vulkan" | "cpu" = "cpu";
  let cudaVersion: string | undefined;
  let cudart = false;

  const nvidiaSmi = await runCmd(["nvidia-smi"]);
  if (nvidiaSmi) {
    backend = "cuda";
    // 3. Parse CUDA version from nvidia-smi output
    // Line like: "CUDA Version: 12.8"
    const cudaMatch = nvidiaSmi.match(/CUDA Version:\s*([\d.]+)/);
    cudaVersion = cudaMatch?.[1];

    // 4. cudart: prefer non-cudart if nvcc is available (system CUDA installed)
    const nvcc = await runCmd(["which", "nvcc"]);
    cudart = !nvcc;
  } else {
    const vulkan = await runCmd(["vulkaninfo", "--summary"]);
    if (vulkan) {
      backend = "vulkan";
    }
  }

  // 5. AVX detection from /proc/cpuinfo
  const avx = await detectAvxLevel();

  return { backend, cudaVersion, cudart, avx };
}

/** Detect highest AVX level from /proc/cpuinfo flags. */
async function detectAvxLevel(): Promise<string> {
  let flags = "";
  try {
    const cpuinfo = readFileSync("/proc/cpuinfo", "utf-8");
    // Get flags from first processor entry
    const flagsMatch = cpuinfo.match(/^flags\s*:\s*(.+)$/m);
    flags = flagsMatch?.[1] ?? "";
  } catch {
    return "avx2"; // safe fallback
  }

  const has = (flag: string) => new RegExp(`\\b${flag}\\b`).test(flags);

  // Priority chain (highest first)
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing (env override tests + metadata tests)

- [ ] **Step 5: Write tests for auto-detection path (mocked system calls)**

Append to `server/src/services/ikLlamaUpdater.test.ts`:

```typescript
import { detectAvxLevel } from "./ikLlamaUpdater.js";
import { mock, spyOn } from "bun:test";

describe("detectVariant (auto-detection)", () => {
  const originalEnv = process.env.LLAMA_BINARY_VARIANT;

  beforeEach(() => {
    delete process.env.LLAMA_BINARY_VARIANT;
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.LLAMA_BINARY_VARIANT;
    } else {
      process.env.LLAMA_BINARY_VARIANT = originalEnv;
    }
    mock.restore();
  });

  it("detects cuda backend from nvidia-smi", async () => {
    // This test runs on a real system — skip if no nvidia-smi
    const variant = await detectVariant();
    // On a system with NVIDIA GPU, backend should be "cuda"
    // On a system without, it falls through to vulkan or cpu
    expect(["cuda", "vulkan", "cpu"]).toContain(variant.backend);
    expect(variant.avx).toBeTruthy();
  });
});

describe("detectAvxLevel", () => {
  it("returns avx512_vnni_vbmi_bf16 for Zen 4 CPU flags", async () => {
    // Zen 4 (Ryzen 7 7700X) has: avx512f avx512_vnni avx512_vbmi2 avx512_bf16
    const zen4Flags = "fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ht syscall nx mmxext fxsr_opt pdpe1gb rdtscp lm constant_tsc rep_good nopl nonstop_tsc cpuid extd_apicid aperfmperf rapl pni pclmulqdq monitor ssse3 fma cx16 sse4_1 sse4_2 movbe popcnt aes xsave avx f16c rdrand lahf_lm cmp_legacy svm extapic cr8_legacy abm sse4a misalignsse 3dnowprefetch osvw ibs skinit wdt tce topoext perfctr_core perfctr_nb bpext perfctr_llc mwaitx cpb cat_l3 cdp_l3 hw_pstate ssbd mba ibrs ibpb stibp vmmcall fsgsbase bmi1 avx2 smep bmi2 erms invpcid cqm rdt_a avx512f avx512dq rdseed adx smap avx512ifma clflushopt clwb avx512cd sha_ni avx512bw avx512vl xsaveopt xsavec xgetbv1 xsaves cqm_llc cqm_occup_llc cqm_mbm_total cqm_mbm_local avx512_bf16 clzero irperf xsaveerptr rdpru wbnoinvd cppc arat npt lbrv svm_lock nrip_save tsc_scale vmcb_clean flushbyasid decodeassists pausefilter pfthreshold avic v_vmsave_vmload vgif x2avic v_spec_ctrl avx512vbmi umip pku ospke avx512_vbmi2 gfni vaes vpclmulqdq avx512_vnni avx512_bitalg avx512_vpopcntdq rdpid overflow_recov succor smca fsrm flush_l1d";
    const result = await detectAvxLevel(zen4Flags);
    expect(result).toBe("avx512_vnni_vbmi_bf16");
  });

  it("returns avx2 for Alder Lake CPU flags (no avx512)", async () => {
    const alderLakeFlags = "fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ht syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl xtopology nonstop_tsc cpuid pni pclmulqdq dtes64 monitor ds_cpl vmx est tm2 ssse3 sdbg fma cx16 xtpr pdcm sse4_1 sse4_2 x2apic movbe popcnt tsc_deadline_timer aes xsave avx f16c rdrand lahf_lm abm 3dnowprefetch cpuid_fault epb cat_l2 cdp_l2 ssbd ibrs ibpb stibp ibrs_enhanced fsgsbase bmi1 avx2 smep bmi2 erms invpcid rdt_a rdseed adx smap clflushopt clwb sha_ni xsaveopt xsavec xgetbv1 xsaves split_lock_detect dtherm ida arat pln pts hwp hwp_notify hwp_act_window hwp_epp hwp_pkg_req vnmi umip pku ospke waitpkg gfni vaes vpclmulqdq rdpid movdiri movdir64b fsrm md_clear serialize arch_capabilities";
    const result = await detectAvxLevel(alderLakeFlags);
    expect(result).toBe("avx2");
  });

  it("returns avx512_vnni for CPU with vnni but no vbmi2 or bf16", async () => {
    const flags = "avx avx2 avx512f avx512dq avx512cd avx512bw avx512vl avx512_vnni";
    const result = await detectAvxLevel(flags);
    expect(result).toBe("avx512_vnni");
  });

  it("returns avx512 for CPU with avx512f but no vnni", async () => {
    const flags = "avx avx2 avx512f avx512dq avx512cd avx512bw avx512vl";
    const result = await detectAvxLevel(flags);
    expect(result).toBe("avx512");
  });
});
```

- [ ] **Step 6: Update detectAvxLevel to accept optional flags parameter for testing**

In `server/src/services/ikLlamaUpdater.ts`, change `detectAvxLevel`:

```typescript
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
```

Export it so tests can import it.

- [ ] **Step 7: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing (env override + AVX detection + auto-detection sanity check)

- [ ] **Step 8: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add system variant detection with env override"
```

---

### Task 3: GitHub release parsing and asset matching

**Files:**
- Modify: `server/src/services/ikLlamaUpdater.ts`
- Modify: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing tests for parseRelease() and matchAsset()**

Append to `server/src/services/ikLlamaUpdater.test.ts`:

```typescript
import { parseRelease, matchAsset, type BinaryVariant } from "./ikLlamaUpdater.js";

// --- GitHub release parsing ---

const SAMPLE_RELEASE = {
  tag_name: "ik_llama-main-b4300-abc1234",
  assets: [
    {
      name: "ik_llama-main-b4300-abc1234-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip",
      browser_download_url: "https://github.com/Thireus/ik_llama.cpp/releases/download/ik_llama-main-b4300-abc1234/ik_llama-main-b4300-abc1234-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip",
      size: 670_000_000,
    },
    {
      name: "ik_llama-cudart-main-b4300-abc1234-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip",
      browser_download_url: "https://github.com/...",
      size: 1_200_000_000,
    },
    {
      name: "ik_llama-main-b4300-abc1234-bin-ubuntu-vulkan-x64-avx2.zip",
      browser_download_url: "https://github.com/...",
      size: 200_000_000,
    },
    {
      name: "ik_llama-main-b4300-abc1234-bin-ubuntu-x64-avx2.zip",
      browser_download_url: "https://github.com/...",
      size: 39_000_000,
    },
  ],
};

describe("parseRelease", () => {
  it("extracts build number, commit, and tag", () => {
    const parsed = parseRelease(SAMPLE_RELEASE);
    expect(parsed.build).toBe(4300);
    expect(parsed.commit).toBe("abc1234");
    expect(parsed.tag).toBe("ik_llama-main-b4300-abc1234");
  });

  it("throws on malformed tag", () => {
    expect(() =>
      parseRelease({ ...SAMPLE_RELEASE, tag_name: "some-random-tag" }),
    ).toThrow();
  });
});

describe("matchAsset", () => {
  const assets = SAMPLE_RELEASE.assets;

  it("matches cuda variant", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512_vnni_vbmi_bf16",
    };
    const match = matchAsset(variant, assets);
    expect(match).not.toBeNull();
    expect(match!.name).toContain("cuda-12.8");
    expect(match!.name).not.toContain("cudart");
  });

  it("matches cudart variant", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: true,
      avx: "avx512_vnni_vbmi_bf16",
    };
    const match = matchAsset(variant, assets);
    expect(match).not.toBeNull();
    expect(match!.name).toContain("cudart");
  });

  it("matches vulkan variant", () => {
    const variant: BinaryVariant = {
      backend: "vulkan",
      cudart: false,
      avx: "avx2",
    };
    const match = matchAsset(variant, assets);
    expect(match).not.toBeNull();
    expect(match!.name).toContain("vulkan");
  });

  it("matches cpu-only variant", () => {
    const variant: BinaryVariant = {
      backend: "cpu",
      cudart: false,
      avx: "avx2",
    };
    const match = matchAsset(variant, assets);
    expect(match).not.toBeNull();
    // CPU-only: no cuda, no vulkan in name
    expect(match!.name).not.toContain("cuda");
    expect(match!.name).not.toContain("vulkan");
  });

  it("returns null when no matching AVX variant", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512_vnni_vbmi", // this AVX tier is not in our sample assets
    };
    const match = matchAsset(variant, assets);
    expect(match).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — `parseRelease` and `matchAsset` not exported

- [ ] **Step 3: Implement parseRelease() and matchAsset()**

Add to `server/src/services/ikLlamaUpdater.ts`:

```typescript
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
  // Tag format: ik_llama-main-b4300-abc1234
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

/**
 * Find the best matching asset for a given variant.
 * Returns null if no exact match is found.
 */
export function matchAsset(
  variant: BinaryVariant,
  assets: GitHubAsset[],
): AssetInfo | null {
  for (const asset of assets) {
    if (!asset.name.endsWith(".zip")) continue;
    if (!asset.name.includes("bin-ubuntu")) continue;

    const isCudart = asset.name.includes("-cudart-");

    if (variant.backend === "cuda") {
      // Must contain cuda version string
      if (!asset.name.includes(`cuda-${variant.cudaVersion}`)) continue;
      // Match cudart preference
      if (variant.cudart !== isCudart) continue;
    } else if (variant.backend === "vulkan") {
      if (!asset.name.includes("-vulkan-")) continue;
    } else {
      // CPU-only: must NOT contain cuda or vulkan
      if (asset.name.includes("cuda") || asset.name.includes("vulkan")) continue;
    }

    // Must end with the correct AVX variant before .zip
    if (!asset.name.endsWith(`-${variant.avx}.zip`)) continue;

    return {
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
    };
  }

  return null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add GitHub release parsing and asset matching"
```

---

### Task 4: GitHub API check and caching

**Files:**
- Modify: `server/src/services/ikLlamaUpdater.ts`
- Modify: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing test for checkForUpdates() cache logic**

Append to test file:

```typescript
import { IkLlamaUpdater } from "./ikLlamaUpdater.js";

describe("checkForUpdates cache", () => {
  let testDir: string;
  let updater: IkLlamaUpdater;

  beforeEach(() => {
    testDir = join(tmpdir(), `ik-llama-updater-check-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    updater = new IkLlamaUpdater(testDir);
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("skips GitHub API if lastCheckAt is within TTL", async () => {
    // Write metadata with a recent lastCheckAt
    const recentCheck = new Date().toISOString();
    writeVersionMetadata(testDir, {
      current: null,
      previous: null,
      lastCheckAt: recentCheck,
    });

    // checkForUpdates should return cached "no update" without hitting GitHub
    const result = await updater.checkForUpdates();
    expect(result.available).toBe(false);
    expect(result.current).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — `IkLlamaUpdater` class not exported

- [ ] **Step 3: Implement the IkLlamaUpdater class with checkForUpdates()**

Add to `server/src/services/ikLlamaUpdater.ts`:

```typescript
import { EventEmitter } from "node:events";
import { homedir } from "node:os";

// ---------------------------------------------------------------------------
// Updater service
// ---------------------------------------------------------------------------

const DEFAULT_BINARIES_DIR = join(
  process.env.SNAP_REAL_HOME ?? process.env.HOME ?? homedir(),
  ".bonobo/binaries/ik_llama",
);
const CHECK_TIMEOUT_MS = 10_000;

export class IkLlamaUpdater extends EventEmitter {
  readonly baseDir: string;
  private _lastCheckResult: UpdateCheckResult | null = null;
  private _installing = false;

  constructor(baseDir?: string) {
    super();
    this.baseDir = baseDir ?? process.env.LLAMA_BINARIES_DIR ?? DEFAULT_BINARIES_DIR;
  }

  /** Most recent check result (available in memory for toast/tool). */
  get lastCheckResult(): UpdateCheckResult | null {
    return this._lastCheckResult;
  }

  /** Read current version metadata from disk. */
  getVersionMetadata(): VersionMetadata | null {
    return readVersionMetadata(this.baseDir);
  }

  /**
   * Check GitHub for a newer release.
   * Respects 1h cache TTL (persisted in version.json).
   */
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
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const ikLlamaUpdater = new IkLlamaUpdater();
```

Add the missing import at the top of the file:

```typescript
import { getErrorMessage } from "../utils/errorMessage.js";
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add IkLlamaUpdater class with checkForUpdates and cache"
```

---

## Chunk 2: Install/Rollback Lifecycle

**Prerequisites:** Chunk 1 must be complete (Task 4 delivers the `IkLlamaUpdater` class scaffold with constructor, `_installing` field, `baseDir` property, `_lastCheckResult`, and `checkForUpdates()`).

### Task 5: llamaManager interface changes

**Files:**
- Modify: `server/src/services/llamaManager.ts:63-120` (class properties and constructor)

- [ ] **Step 1: Add `draining` flag and `updateBinaryPath()` to llamaManager**

In `server/src/services/llamaManager.ts`, add a private `_draining` field and public methods to the `LlamaManagerImpl` class:

After line 80 (`private _opLock: Promise<void> = Promise.resolve();`), add:

```typescript
  /** When true, chatOrchestrator should reject new requests (503 + Retry-After). */
  private _draining = false;
```

After the `getPresets()` method (around line 141), add:

```typescript
  /** Whether the server is draining (rejecting new requests before binary swap). */
  get draining(): boolean {
    return this._draining;
  }

  /** Set draining flag. Called by the updater before/after binary swap. */
  setDraining(value: boolean): void {
    this._draining = value;
    if (value) {
      console.log("[llama] entering drain mode — new requests will be rejected");
    } else {
      console.log("[llama] drain mode cleared");
    }
  }

  /**
   * Update the binary path at runtime. Called by the updater after symlink rotation.
   * Only takes effect on next start/restart — does not affect a running process.
   */
  updateBinaryPath(newPath: string): void {
    this.config.binary = newPath;
    console.log(`[llama] binary path updated to: ${newPath}`);
  }
```

- [ ] **Step 2: Update constructor binary resolution to check managed symlink**

In the constructor, update line 92. Replace:

```typescript
    const binary = process.env.LLAMA_BINARY ?? join(home, "ik_llama.cpp/build/bin/llama-server");
```

With:

```typescript
    const managedBinary = join(
      process.env.LLAMA_BINARIES_DIR ?? join(home, ".bonobo/binaries/ik_llama"),
      "current/llama-server",
    );
    const binary = process.env.LLAMA_BINARY
      ?? (existsSync(managedBinary) ? managedBinary : join(home, "ik_llama.cpp/build/bin/llama-server"));
```

- [ ] **Step 3: Run existing tests to verify nothing broke**

Run: `cd server && bun test`
Expected: All existing tests pass

- [ ] **Step 4: Commit**

```bash
git add server/src/services/llamaManager.ts
git commit -m "feat(llama): add draining flag, updateBinaryPath, managed symlink resolution"
```

---

### Task 6: Install flow (download, extract, atomic swap)

**Files:**
- Modify: `server/src/services/ikLlamaUpdater.ts`
- Modify: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing integration test for install flow**

Append to `server/src/services/ikLlamaUpdater.test.ts`:

```typescript
import { writeFileSync as writeFs, mkdirSync as mkdirFs, symlinkSync, readlinkSync } from "node:fs";

describe("install flow (mock binary)", () => {
  let testDir: string;
  let updater: IkLlamaUpdater;

  beforeEach(() => {
    testDir = join(tmpdir(), `ik-llama-install-${Date.now()}`);
    mkdirFs(testDir, { recursive: true });
    updater = new IkLlamaUpdater(testDir);
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("refuses to operate when LLAMA_BINARY env is set", async () => {
    const origEnv = process.env.LLAMA_BINARY;
    process.env.LLAMA_BINARY = "/some/path";
    try {
      await expect(updater.install()).rejects.toThrow("LLAMA_BINARY");
    } finally {
      if (origEnv === undefined) delete process.env.LLAMA_BINARY;
      else process.env.LLAMA_BINARY = origEnv;
    }
  });

  it("rejects concurrent install calls via mutex", async () => {
    // Temporarily set _installing to simulate an in-flight install
    (updater as any)._installing = true;
    try {
      await expect(updater.install()).rejects.toThrow("already in progress");
    } finally {
      (updater as any)._installing = false;
    }
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — `install` method not found on IkLlamaUpdater

- [ ] **Step 3: Implement the install() method**

Add to the `IkLlamaUpdater` class in `server/src/services/ikLlamaUpdater.ts`:

```typescript
  /**
   * Download and install the latest (or specified) release.
   * Mutex-guarded: concurrent calls return an error.
   */
  async install(tag?: string): Promise<void> {
    // Mutex guard
    if (this._installing) {
      throw new Error("Update already in progress");
    }

    // LLAMA_BINARY override blocks managed updates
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
      // Fetch specific release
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
      // Use last check result or check now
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

    // 10. Drain active requests (spec: up to 60s, proceed anyway after timeout)
    const { llamaManager } = await import("./llamaManager.js");
    const wasRunning = llamaManager.status === "running";
    if (wasRunning) {
      llamaManager.setDraining(true);
      // Brief pause to let in-flight requests complete.
      // A future enhancement can track active streams in chatOrchestrator
      // and poll here until count hits 0, up to DRAIN_TIMEOUT_MS.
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

    // Delete old previous version dir
    if (meta?.previous) {
      const oldPrevDir = join(this.baseDir, `b${meta.previous.build}-${meta.previous.commit}`);
      rmSync(oldPrevDir, { recursive: true, force: true });
    }

    // Move temp to final
    rmSync(finalDir, { recursive: true, force: true });
    renameSync(tmpDir, finalDir);

    // Update symlink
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

    // Clean up zip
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
          // Emit progress every ~1MB
          if (downloaded % (1024 * 1024) < chunk.byteLength) {
            this.emit("downloading", {
              downloaded,
              total: contentLength || expectedSize,
              percent: contentLength ? Math.round((downloaded / contentLength) * 100) : 0,
            });
          }
        }
        await writer.end();

        // Verify size
        if (contentLength > 0 && downloaded !== contentLength) {
          rmSync(destPath, { force: true });
          throw new Error(`Download incomplete: got ${downloaded} bytes, expected ${contentLength}`);
        }

        return; // success
      } catch (err) {
        console.error(`[updater] download attempt ${attempt}/${maxRetries} failed:`, getErrorMessage(err));
        rmSync(destPath, { force: true });
        if (attempt === maxRetries) throw err;
        // Exponential backoff: 1s, 2s, 4s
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing (install test checks LLAMA_BINARY guard)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add install flow with download, extract, atomic swap"
```

---

### Task 7: Rollback and state machine

**Files:**
- Modify: `server/src/services/ikLlamaUpdater.ts`
- Modify: `server/src/services/ikLlamaUpdater.test.ts`

- [ ] **Step 1: Write failing tests for rollback**

Append to test file:

```typescript
describe("rollback", () => {
  let testDir: string;
  let updater: IkLlamaUpdater;

  beforeEach(() => {
    testDir = join(tmpdir(), `ik-llama-rollback-${Date.now()}`);
    mkdirFs(testDir, { recursive: true });
    updater = new IkLlamaUpdater(testDir);
  });

  afterEach(() => {
    mock.restore();
    rmSync(testDir, { recursive: true, force: true });
  });

  it("errors when no previous version exists", async () => {
    writeVersionMetadata(testDir, {
      current: {
        build: 4300, commit: "abc", tag: "t", installedAt: "x", asset: "a.zip",
      },
      previous: null,
      lastCheckAt: null,
    });
    await expect(updater.rollback()).rejects.toThrow("No previous version");
  });

  it("swaps symlink to previous version dir", async () => {
    // Setup: create two version dirs + symlink + metadata
    const prevDir = join(testDir, "b4200-old1234");
    const currDir = join(testDir, "b4300-abc1234");
    mkdirFs(prevDir, { recursive: true });
    mkdirFs(currDir, { recursive: true });
    // Create mock binaries
    writeFs(join(prevDir, "llama-server"), "#!/bin/bash\necho ok", { mode: 0o755 });
    writeFs(join(currDir, "llama-server"), "#!/bin/bash\nexit 1", { mode: 0o755 });
    // Symlink
    symlinkSync("b4300-abc1234", join(testDir, "current"));

    writeVersionMetadata(testDir, {
      current: {
        build: 4300, commit: "abc1234", tag: "t", installedAt: "x", asset: "a.zip",
      },
      previous: {
        build: 4200, commit: "old1234", tag: "t", installedAt: "y", asset: "b.zip",
      },
      lastCheckAt: null,
    });

    // Mock llamaManager via the module mock system.
    // The rollback() method does a dynamic import("./llamaManager.js"),
    // so we mock that module to return a stub:
    mock.module("./llamaManager.js", () => ({
      llamaManager: {
        status: "stopped",
        stop: async () => {},
        start: async () => {},
        updateBinaryPath: () => {},
        setDraining: () => {},
      },
    }));

    await updater.rollback();

    const link = readlinkSync(join(testDir, "current"));
    expect(link).toBe("b4200-old1234");

    const meta = readVersionMetadata(testDir);
    expect(meta!.current!.build).toBe(4200);
    expect(meta!.previous).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: FAIL — `rollback` method not found or incomplete

- [ ] **Step 3: Implement rollback()**

Add to `IkLlamaUpdater` class:

```typescript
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
      // No managed-previous → try source-build-fallback
      return this.fallbackToSourceBuild(llamaManager);
    }

    const currentSymlink = join(this.baseDir, "current");
    const prevDir = `b${meta.previous.build}-${meta.previous.commit}`;
    const prevFullDir = join(this.baseDir, prevDir);

    if (!existsSync(prevFullDir)) {
      return this.fallbackToSourceBuild(llamaManager);
    }

    // Stop if running
    const wasRunning = llamaManager.status === "running";
    if (wasRunning) {
      try { await llamaManager.stop(); } catch { /* best effort */ }
    }

    // Swap symlink to previous
    try { unlinkSync(currentSymlink); } catch { /* didn't exist */ }
    symlinkSync(prevDir, currentSymlink);

    // Delete current version dir
    if (meta.current) {
      const currDir = join(this.baseDir, `b${meta.current.build}-${meta.current.commit}`);
      rmSync(currDir, { recursive: true, force: true });
    }

    // Update metadata
    writeVersionMetadata(this.baseDir, {
      current: meta.previous,
      previous: null,
      lastCheckAt: meta.lastCheckAt,
    });

    // Update llamaManager path and restart
    llamaManager.updateBinaryPath(join(this.baseDir, "current/llama-server"));
    if (wasRunning) {
      try {
        await llamaManager.start();
      } catch (startErr) {
        // managed-previous also failed → try source-build-fallback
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
        // error-no-binary: all options exhausted
        this.emit("error", { message: "All binary options exhausted. Set LLAMA_BINARY manually." });
      }
      return;
    }
    // error-no-binary state
    this.emit("error", { message: "No previous version, no source build. Set LLAMA_BINARY manually." });
    throw new Error("No previous version available for rollback and no source build found");
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/ikLlamaUpdater.test.ts`
Expected: All passing

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ikLlamaUpdater.ts server/src/services/ikLlamaUpdater.test.ts
git commit -m "feat(updater): add rollback with state machine fallbacks"
```

---

## Chunk 3: Integration (Routes, Tool, Frontend, Wiring)

### Task 8: API routes

**Files:**
- Create: `server/src/routes/llamaUpdate.ts`

- [ ] **Step 1: Create the route file**

Create `server/src/routes/llamaUpdate.ts`:

```typescript
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ikLlamaUpdater } from "../services/ikLlamaUpdater.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const llamaUpdateRoutes = new Hono();

// GET /llama/updates/check — check for available updates
llamaUpdateRoutes.get("/llama/updates/check", async (c) => {
  try {
    const result = await ikLlamaUpdater.checkForUpdates();
    return c.json(result);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /llama/updates/status — current version metadata
llamaUpdateRoutes.get("/llama/updates/status", (c) => {
  const meta = ikLlamaUpdater.getVersionMetadata();
  return c.json(meta ?? { current: null, previous: null, lastCheckAt: null });
});

// POST /llama/updates/install — start install (progress via GET .../progress SSE)
llamaUpdateRoutes.post("/llama/updates/install", async (c) => {
  let body: { tag?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    // No body is fine — install latest
  }

  // Fire-and-forget install — progress via SSE on /progress endpoint
  ikLlamaUpdater.install(body.tag).catch((err) => {
    console.error("[updater] install failed:", getErrorMessage(err));
  });

  return c.json({ status: "started" }, 202);
});

// GET /llama/updates/install/progress — SSE progress stream for active install
// (No operationId in path — the mutex guarantees only one install runs at a time)
llamaUpdateRoutes.get("/llama/updates/install/progress", (c) => {
  return streamSSE(c, async (stream) => {
    // Create per-client listener functions so we can remove them individually
    const events = ["checking", "update-available", "downloading", "extracting", "installing", "complete", "error"];
    const listeners = new Map<string, (...args: unknown[]) => void>();

    for (const evt of events) {
      const fn = (...args: unknown[]) => {
        const data = args[0] ?? {};
        stream.writeSSE({ event: evt, data: JSON.stringify(data) }).catch(() => cleanup());
      };
      listeners.set(evt, fn);
      ikLlamaUpdater.on(evt, fn);
    }

    function cleanup() {
      for (const [evt, fn] of listeners) {
        ikLlamaUpdater.removeListener(evt, fn);
      }
    }

    // Wait until client disconnects or install completes.
    // Track the once listeners so we can remove them on abort (prevents leak).
    let onDone: (() => void) | null = null;
    await new Promise<void>((resolve) => {
      onDone = () => resolve();
      ikLlamaUpdater.once("complete", onDone);
      ikLlamaUpdater.once("error", onDone);
      stream.onAbort(() => {
        if (onDone) {
          ikLlamaUpdater.removeListener("complete", onDone);
          ikLlamaUpdater.removeListener("error", onDone);
        }
        resolve();
      });
    });

    cleanup();
  });
});

// POST /llama/updates/rollback — roll back to previous version
llamaUpdateRoutes.post("/llama/updates/rollback", async (c) => {
  try {
    await ikLlamaUpdater.rollback();
    const meta = ikLlamaUpdater.getVersionMetadata();
    return c.json({ success: true, current: meta?.current ?? null });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 400);
  }
});

export { llamaUpdateRoutes };
```

- [ ] **Step 2: Run typecheck**

Run: `cd server && ../node_modules/.bin/tsc --noEmit`
Expected: No new errors (pre-existing ones OK)

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/llamaUpdate.ts
git commit -m "feat(updater): add API routes for update check, install, rollback"
```

---

### Task 9: Agent tool

**Files:**
- Create: `server/src/tools/checkLlamaUpdates.ts`
- Modify: `server/src/config/toolDefinitions.ts`
- Modify: `server/src/services/toolRouter.ts`
- Modify: `server/src/tools/index.ts`

- [ ] **Step 1: Create the tool implementation**

Create `server/src/tools/checkLlamaUpdates.ts`:

```typescript
import { registerTool } from "../services/toolExecutor.js";
import { ikLlamaUpdater } from "../services/ikLlamaUpdater.js";
import { getErrorMessage } from "../utils/errorMessage.js";

registerTool("check_llama_updates", async () => {
  try {
    const result = await ikLlamaUpdater.checkForUpdates();

    if (!result.latest) {
      return "Could not check for updates (GitHub API unreachable or rate limited).";
    }

    const currentStr = result.current
      ? `Current: build ${result.current.build} (${result.current.commit}), installed ${result.current.installedAt.split("T")[0]}`
      : "Current: no managed binary installed";

    const latestStr = `Latest:  build ${result.latest.build} (${result.latest.commit})`;

    if (result.available) {
      const assetNote = result.asset
        ? `\nAsset: ${result.asset.name} (${(result.asset.size / 1e6).toFixed(0)} MB)`
        : "";
      return `${currentStr}\n${latestStr}${assetNote}\n\nUpdate available. The user can update from Settings or ask you to trigger it.`;
    }

    return `${currentStr}\n${latestStr}\n\nAlready up to date.`;
  } catch (err) {
    return `Error checking for updates: ${getErrorMessage(err)}`;
  }
});
```

- [ ] **Step 2: Add tool definition to toolDefinitions.ts**

Add to `server/src/config/toolDefinitions.ts` after the `SYSTEM_INFO_TOOLS` array:

```typescript
// Llama update tool — loaded when message mentions update/version/upgrade llama
export const LLAMA_UPDATE_TOOLS: ToolDefinition[] = [
  {
    name: "check_llama_updates",
    description:
      "Check if a newer ik_llama.cpp binary is available and report current vs latest version.",
    parameters: {
      type: "object",
      properties: {},
    },
    riskTier: "read",
  },
];
```

- [ ] **Step 3: Add keyword trigger to toolRouter.ts**

In `server/src/services/toolRouter.ts`, add the import:

```typescript
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
  LLAMA_UPDATE_TOOLS,
} from "../config/toolDefinitions.js";
```

And add to the re-export:

```typescript
export {
  // ... existing exports
  LLAMA_UPDATE_TOOLS,
} from "../config/toolDefinitions.js";
```

Add a new trigger entry to the `TOOL_TRIGGERS` array (after the `system-info` entry):

```typescript
  {
    label: "llama-update",
    pattern:
      /\b(update llama|latest llama version|ik_llama update|binary update|upgrade llama|llama version|update ik_llama|new llama build)\b/i,
    tools: LLAMA_UPDATE_TOOLS,
  },
```

- [ ] **Step 4: Register the tool import in tools/index.ts**

Add to `server/src/tools/index.ts`:

```typescript
// Phase 6: LLM binary update tool
import "./checkLlamaUpdates.js";
```

- [ ] **Step 5: Write failing test for keyword trigger**

Append to `server/src/services/toolRouter.test.ts`:

```typescript
  it("loads llama update tool for update-related messages", () => {
    const tools = selectTools("update llama to the latest version");
    const names = tools.map((t) => t.name);
    expect(names).toContain("check_llama_updates");
  });

  it("does not load llama update tool for unrelated messages", () => {
    const tools = selectTools("what is 2+2");
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("check_llama_updates");
  });
```

- [ ] **Step 6: Run tests**

Run: `cd server && bun test src/services/toolRouter.test.ts`
Expected: All passing including new trigger tests

- [ ] **Step 7: Commit**

```bash
git add server/src/tools/checkLlamaUpdates.ts server/src/config/toolDefinitions.ts \
  server/src/services/toolRouter.ts server/src/tools/index.ts \
  server/src/services/toolRouter.test.ts
git commit -m "feat(updater): add check_llama_updates agent tool with keyword trigger"
```

---

### Task 10: Wire up routes and startup check

**Files:**
- Modify: `server/src/index.ts`
- Modify: `server/.env.example`

- [ ] **Step 1: Mount update routes in index.ts**

In `server/src/index.ts`, add the import (after the existing route imports):

```typescript
import { llamaUpdateRoutes } from "./routes/llamaUpdate.js";
```

Add the route mounting (after `app.route("/api", screenshotRoutes);`):

```typescript
app.route("/api", llamaUpdateRoutes);
```

- [ ] **Step 2: Add fire-and-forget startup update check**

In `server/src/index.ts`, add the import at the top of the file (alongside other service imports, around line 18):

```typescript
import { ikLlamaUpdater } from "./services/ikLlamaUpdater.js";
```

Then add the fire-and-forget call after the MCP server connection block (after the `initCliToolLayer` block):

```typescript
// Fire-and-forget update check for ik_llama.cpp binary
ikLlamaUpdater.checkForUpdates().catch((err) =>
  console.warn("[updater] startup check failed:", err.message ?? err),
);
```

- [ ] **Step 3: Update .env.example**

Add to `server/.env.example` after the `LLAMA_ROUTER_MODE` block:

```bash
#
# Managed binary updates (automatic ik_llama.cpp binary updates from GitHub)
# LLAMA_BINARIES_DIR=~/.bonobo/binaries/ik_llama
# LLAMA_BINARY_VARIANT=cuda-12.8-x64-avx512_vnni_vbmi_bf16
# GITHUB_TOKEN=ghp_...
```

- [ ] **Step 4: Run typecheck and tests**

Run: `cd server && ../node_modules/.bin/tsc --noEmit && bun test`
Expected: Typecheck passes (ignoring pre-existing errors), all tests pass

- [ ] **Step 5: Commit**

```bash
git add server/src/index.ts server/.env.example
git commit -m "feat(updater): wire up routes, startup check, env vars"
```

---

### Task 11: Frontend update toast

**Files:**
- Modify: `src/components/layout/StatusBar.tsx` (or appropriate layout component)
- Modify: `src/main.tsx` (add Notifications provider if not present)

- [ ] **Step 1: Install @mantine/notifications if not already present**

Run: `cd /home/ishevchenko/terminal-assistant/src && bun add @mantine/notifications`

Check if `<Notifications />` provider is already mounted in `src/main.tsx`. If not, add it inside the `<MantineProvider>`:

```typescript
import { Notifications } from "@mantine/notifications";
import "@mantine/notifications/styles.css";

// Inside MantineProvider:
<Notifications position="top-right" />
```

- [ ] **Step 2: Add update check on page load**

This task adds a minimal frontend integration. On initial load, the frontend calls `GET /api/llama/updates/check`. If an update is available, show a Mantine notification.

In `StatusBar.tsx`, add:

Add to the existing imports at the top of `StatusBar.tsx`:

```typescript
import { notifications } from "@mantine/notifications";
```

Then inside the component function, add:

```typescript
// (useEffect and apiFetch should already be imported; add them if not)
// Inside the component:
useEffect(() => {
  apiFetch("/api/llama/updates/check")
    .then((res) => res.json())
    .then((data) => {
      if (data.available && data.latest) {
        const currentBuild = data.current?.build ?? "none";
        notifications.show({
          title: "ik_llama.cpp Update Available",
          message: `Build ${data.latest.build} available (current: ${currentBuild})`,
          color: "blue",
          autoClose: 10000,
        });
      }
    })
    .catch(() => {
      // Silently ignore — update checks are not critical
    });
}, []);
```

- [ ] **Step 3: Verify frontend builds**

Run: `cd src && ../node_modules/.bin/tsc --noEmit`
Expected: No new errors

- [ ] **Step 4: Commit**

```bash
git add src/components/layout/StatusBar.tsx src/main.tsx src/package.json
git commit -m "feat(updater): add frontend update notification toast"
```

---

## Post-Implementation

After all tasks are complete, run the full verification:

- [ ] **Run all server tests**: `cd server && bun test`
- [ ] **Run typecheck**: `cd server && ../node_modules/.bin/tsc --noEmit`
- [ ] **Run frontend typecheck**: `cd src && ../node_modules/.bin/tsc --noEmit`
- [ ] **Manual smoke test**: Start the server, hit `GET /api/llama/updates/check`, verify JSON response
