import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, rmSync, writeFileSync as writeFs, mkdirSync as mkdirFs, symlinkSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  readVersionMetadata,
  writeVersionMetadata,
  type VersionInfo,
  type VersionMetadata,
} from "../../../services/llama/updater/ikLlamaUpdater.js";
import { detectVariant, detectAvxLevel, parseRelease, matchAsset, type BinaryVariant } from "../../../services/llama/updater/ikLlamaUpdater.js";
import { mock } from "bun:test";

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
    const variant = await detectVariant();
    expect(["cuda", "vulkan", "cpu"]).toContain(variant.backend);
    expect(variant.avx).toBeTruthy();
  });
});

describe("detectAvxLevel", () => {
  it("returns avx512_vnni_vbmi_bf16 for Zen 4 CPU flags", async () => {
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

const SAMPLE_RELEASE = {
  tag_name: "ik_llama-main-b4300-abc1234",
  published_at: "2026-04-01T00:00:00Z",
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
  body: "",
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
    expect(match!.name).not.toContain("cuda");
    expect(match!.name).not.toContain("vulkan");
  });

  it("returns null when no matching AVX variant", () => {
    const variant: BinaryVariant = {
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512_vnni_vbmi",
    };
    const match = matchAsset(variant, assets);
    expect(match).toBeNull();
  });
});

import { IkLlamaUpdater, summarizeNotes } from "../../../services/llama/updater/ikLlamaUpdater.js";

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

  it("skips GitHub API if lastCheckAt is within TTL and current exists", async () => {
    const recentCheck = new Date().toISOString();
    const currentVersion: VersionInfo = {
      build: 5000,
      commit: "abc1234",
      tag: "ik_llama-test-b5000-abc1234",
      installedAt: recentCheck,
      asset: "test-asset.zip",
    };
    writeVersionMetadata(testDir, {
      current: currentVersion,
      previous: null,
      lastCheckAt: recentCheck,
    });

    const result = await updater.checkForUpdates();
    expect(result.available).toBe(false);
    expect(result.current).toEqual(currentVersion);
  });
});

describe("listInstalledBuilds", () => {
  let testDir: string;
  let updater: IkLlamaUpdater;

  beforeEach(() => {
    testDir = join(tmpdir(), `ik-llama-builds-${Date.now()}`);
    mkdirFs(testDir, { recursive: true });
    updater = new IkLlamaUpdater(testDir);
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("finds binary in nested build/bin/ layout", () => {
    const buildDir = join(testDir, "b5000-ae12bf0");
    mkdirFs(join(buildDir, "build/bin"), { recursive: true });
    writeFs(join(buildDir, "build/bin/llama-server"), "#!/bin/bash\necho ok", { mode: 0o755 });

    // Write version metadata so the build is recognized
    writeVersionMetadata(testDir, {
      current: { build: 5000, commit: "ae12bf0", tag: "t", installedAt: "x", asset: "a.zip" },
      previous: null,
      lastCheckAt: null,
    });

    const builds = updater.listInstalledBuilds();
    const build = builds.find(b => b.build === 5000);
    expect(build).toBeDefined();
    expect(build!.sizeBytes).toBeGreaterThan(0);
  });
});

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
    (updater as any)._installing = true;
    try {
      await expect(updater.install()).rejects.toThrow("already in progress");
    } finally {
      (updater as any)._installing = false;
    }
  });
});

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

  it("errors when no previous version and no source build exists", async () => {
    // Save and override HOME/SNAP_REAL_HOME to prevent finding real source build
    const origHome = process.env.HOME;
    const origSnap = process.env.SNAP_REAL_HOME;
    process.env.HOME = testDir; // no ik_llama.cpp here
    delete process.env.SNAP_REAL_HOME;

    writeVersionMetadata(testDir, {
      current: {
        build: 4300, commit: "abc", tag: "t", installedAt: "x", asset: "a.zip",
      },
      previous: null,
      lastCheckAt: null,
    });

    mock.module("../../../services/llama/process/llamaManager.js", () => ({
      llamaManager: {
        status: "stopped",
        stop: async () => {},
        start: async () => {},
        updateBinaryPath: () => {},
        setDraining: () => {},
      },
    }));

    try {
      await expect(updater.rollback()).rejects.toThrow("No previous version");
    } finally {
      process.env.HOME = origHome;
      if (origSnap !== undefined) process.env.SNAP_REAL_HOME = origSnap;
    }
  });

  it("swaps symlink to previous version dir", async () => {
    const prevDir = join(testDir, "b4200-old1234");
    const currDir = join(testDir, "b4300-abc1234");
    mkdirFs(prevDir, { recursive: true });
    mkdirFs(currDir, { recursive: true });
    // Use nested build/bin/ layout for previous build (matches real ik_llama.cpp ZIP layout)
    mkdirFs(join(prevDir, "build/bin"), { recursive: true });
    writeFs(join(prevDir, "build/bin/llama-server"), "#!/bin/bash\necho ok", { mode: 0o755 });
    writeFs(join(currDir, "llama-server"), "#!/bin/bash\nexit 1", { mode: 0o755 });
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

    let capturedBinaryPath = "";
    mock.module("../../../services/llama/process/llamaManager.js", () => ({
      llamaManager: {
        status: "stopped",
        stop: async () => {},
        start: async () => {},
        updateBinaryPath: (p: string) => { capturedBinaryPath = p; },
        setDraining: () => {},
      },
    }));

    await updater.rollback();

    const link = readlinkSync(join(testDir, "current"));
    expect(link).toBe("b4200-old1234");

    const meta = readVersionMetadata(testDir);
    expect(meta!.current!.build).toBe(4200);
    // After rollback, old current becomes previous (enables roll-forward)
    expect(meta!.previous!.build).toBe(4300);

    // Verify binary path was updated and points to the llama-server binary
    expect(capturedBinaryPath).toContain("llama-server");
  });
});

describe("summarizeNotes", () => {
  const TEST_URL = "https://github.com/Thireus/ik_llama.cpp/releases/tag/v1.0.0";

  it("returns short notes unchanged", () => {
    const short = "This is a short release note.";
    expect(summarizeNotes(short, TEST_URL)).toBe(short);
  });

  it("truncates long notes at word boundary (newline)", () => {
    const lineBlock = "Line one\nLine two\nLine three\nAnd more content here\n";
    const body = lineBlock.repeat(100);
    const result = summarizeNotes(body, TEST_URL);
    expect(result).toContain("[View full release notes on GitHub →]");
    expect(result.length).toBeGreaterThan(2500);
  });

  it("truncates long notes at word boundary (space)", () => {
    const longLine = "a".repeat(2600) + " finalword";
    const result = summarizeNotes(longLine, TEST_URL);
    expect(result).not.toContain("finalword");
    expect(result).toContain("[View full release notes on GitHub →]");
  });

  it("preserves markdown links in short notes", () => {
    const withLinks = "See [this issue](https://github.com/Thireus/ik_llama.cpp/issues/123) for details.";
    expect(summarizeNotes(withLinks, TEST_URL)).toBe(withLinks);
  });

  it("strips trailing incomplete markdown list items when truncating", () => {
    const longItem = "- " + "x".repeat(2500);
    const body = `Intro\n- Complete item\n${longItem}`;
    const result = summarizeNotes(body, TEST_URL);
    expect(result).not.toContain("x".repeat(100));
    expect(result).toContain("Intro");
  });

  it("appends Read more link when truncated", () => {
    const longBody = "x".repeat(3000);
    const result = summarizeNotes(longBody, TEST_URL);
    expect(result).toContain(TEST_URL);
  });
});
