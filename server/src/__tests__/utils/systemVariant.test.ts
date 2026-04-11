/**
 * Unit tests for system variant detection — parseVariantString, detectAvxLevel,
 * and detectVariant.
 */
import { describe, it, expect, beforeEach, mock, spyOn } from "bun:test";
import {
  parseVariantString,
  detectAvxLevel,
  detectVariant,
  runCmd,
  type BinaryVariant,
} from "../../utils/systemVariant.js";

// ---------------------------------------------------------------------------
// parseVariantString
// ---------------------------------------------------------------------------

describe("parseVariantString", () => {
  it("parses cuda variant with version and avx512", () => {
    const v = parseVariantString("cuda-12.8-x64-avx512");
    expect(v).toEqual({
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: false,
      avx: "avx512",
    });
  });

  it("parses cuda variant with avx2", () => {
    const v = parseVariantString("cuda-12.4-x64-avx2");
    expect(v).toEqual({
      backend: "cuda",
      cudaVersion: "12.4",
      cudart: false,
      avx: "avx2",
    });
  });

  it("parses cudart-prefixed cuda variant", () => {
    const v = parseVariantString("cudart-cuda-12.8-x64-avx512");
    expect(v).toEqual({
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: true,
      avx: "avx512",
    });
  });

  it("parses vulkan variant", () => {
    const v = parseVariantString("vulkan-x64-avx2");
    expect(v).toEqual({
      backend: "vulkan",
      cudart: false,
      avx: "avx2",
    });
  });

  it("parses cpu-only variant", () => {
    const v = parseVariantString("x64-avx2");
    expect(v).toEqual({
      backend: "cpu",
      cudart: false,
      avx: "avx2",
    });
  });

  it("parses cpu variant with complex avx suffix", () => {
    const v = parseVariantString("x64-avx512_vnni_vbmi_bf16");
    expect(v).toEqual({
      backend: "cpu",
      cudart: false,
      avx: "avx512_vnni_vbmi_bf16",
    });
  });

  it("throws on empty string", () => {
    expect(() => parseVariantString("")).toThrow("Cannot parse");
  });

  it("throws on invalid/garbage string", () => {
    expect(() => parseVariantString("foobar")).toThrow("Cannot parse");
  });

  it("throws on partial cuda string missing x64 segment", () => {
    expect(() => parseVariantString("cuda-12.8-avx512")).toThrow("Cannot parse");
  });
});

// ---------------------------------------------------------------------------
// detectAvxLevel (with flagsOverride — no filesystem access)
// ---------------------------------------------------------------------------

describe("detectAvxLevel", () => {
  it("returns avx512_vnni_vbmi_bf16 when all top flags present", async () => {
    const flags = "fpu vme sse sse2 avx avx2 avx512f avx512_vnni avx512_vbmi2 avx512_bf16";
    expect(await detectAvxLevel(flags)).toBe("avx512_vnni_vbmi_bf16");
  });

  it("returns avx512_vnni_vbmi when bf16 is absent", async () => {
    const flags = "avx avx2 avx512f avx512_vnni avx512_vbmi2";
    expect(await detectAvxLevel(flags)).toBe("avx512_vnni_vbmi");
  });

  it("returns avx512_vnni_bf16 when vbmi2 is absent", async () => {
    const flags = "avx avx2 avx512f avx512_vnni avx512_bf16";
    expect(await detectAvxLevel(flags)).toBe("avx512_vnni_bf16");
  });

  it("returns avx512_vnni when only avx512f + vnni present", async () => {
    const flags = "avx avx2 avx512f avx512_vnni";
    expect(await detectAvxLevel(flags)).toBe("avx512_vnni");
  });

  it("returns avx512 when only avx512f present (no vnni/vbmi)", async () => {
    const flags = "avx avx2 avx512f";
    expect(await detectAvxLevel(flags)).toBe("avx512");
  });

  it("returns avx2 when no avx512 flags present", async () => {
    const flags = "avx avx2 sse4_2";
    expect(await detectAvxLevel(flags)).toBe("avx2");
  });

  it("returns avx2 when flags contain no avx512 features", async () => {
    // Note: empty string is falsy so detectAvxLevel("") falls through to
    // /proc/cpuinfo.  Use a non-empty string with no AVX512 flags instead.
    expect(await detectAvxLevel("fpu vme sse sse2")).toBe("avx2");
  });

  it("empty string falls through to /proc/cpuinfo (falsy override)", async () => {
    // Empty string is falsy, so the function reads the real /proc/cpuinfo.
    // We just verify it returns one of the known AVX level strings.
    const validLevels = [
      "avx2",
      "avx512",
      "avx512_vnni",
      "avx512_vnni_bf16",
      "avx512_vnni_vbmi",
      "avx512_vnni_vbmi_bf16",
    ];
    const result = await detectAvxLevel("");
    expect(validLevels).toContain(result);
  });

  it("recognizes avx_ne_convert as bf16 equivalent", async () => {
    const flags = "avx avx2 avx512f avx512_vnni avx512_vbmi2 avx_ne_convert";
    expect(await detectAvxLevel(flags)).toBe("avx512_vnni_vbmi_bf16");
  });
});

// ---------------------------------------------------------------------------
// detectVariant — with env override
// ---------------------------------------------------------------------------

describe("detectVariant", () => {
  const originalEnv = process.env.LLAMA_BINARY_VARIANT;

  beforeEach(() => {
    // Clean up env between tests
    delete process.env.LLAMA_BINARY_VARIANT;
  });

  // Restore original env after all tests in this block
  // (bun:test doesn't have afterAll in older versions, but beforeEach cleans up)

  it("uses LLAMA_BINARY_VARIANT env override when set", async () => {
    process.env.LLAMA_BINARY_VARIANT = "cudart-cuda-12.8-x64-avx512";
    const v = await detectVariant();
    expect(v).toEqual({
      backend: "cuda",
      cudaVersion: "12.8",
      cudart: true,
      avx: "avx512",
    });

    // Restore
    if (originalEnv !== undefined) {
      process.env.LLAMA_BINARY_VARIANT = originalEnv;
    } else {
      delete process.env.LLAMA_BINARY_VARIANT;
    }
  });
});
