/**
 * Unit tests for preset override layer — verifies merge precedence,
 * validation, and field whitelisting.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import {
  resolvePreset,
  validateOverrides,
  loadOverrides,
  saveOverrides,
  invalidateCache,
  getActivePresetId,
  setActivePresetId,
} from "../../config/presetOverrides.js";
import { findPreset, presetToArgs } from "../../config/modelPresets.js";

// Pin FORCE_XML_TOOLS off — local .env may flip it on, which would suppress
// spec-decoding regardless of the override under test.
const PREV_FORCE_XML = process.env.FORCE_XML_TOOLS;
beforeAll(() => { delete process.env.FORCE_XML_TOOLS; });
afterAll(() => {
  if (PREV_FORCE_XML === undefined) delete process.env.FORCE_XML_TOOLS;
  else process.env.FORCE_XML_TOOLS = PREV_FORCE_XML;
});

// Reset overrides before each test
beforeEach(() => {
  saveOverrides({});
  invalidateCache();
});

describe("resolvePreset", () => {
  it("returns base preset when no overrides exist", () => {
    const base = findPreset("qwen3.5-9b-q4km")!;
    const resolved = resolvePreset("qwen3.5-9b-q4km")!;
    expect(resolved.contextSize).toBe(base.contextSize);
    expect(resolved.cacheRam).toBe(base.cacheRam);
    expect(resolved.nativeToolCalling).toBe(base.nativeToolCalling);
  });

  it("applies preset-specific overrides", () => {
    saveOverrides({
      "qwen3.5-9b-q4km": { cacheRam: 32768, threads: 4 },
    });
    invalidateCache();

    const resolved = resolvePreset("qwen3.5-9b-q4km")!;
    expect(resolved.cacheRam).toBe(32768);
    expect(resolved.threads).toBe(4);
    // Unchanged fields from base
    expect(resolved.flashAttention).toBe(true);
  });

  it("applies global overrides to all presets", () => {
    saveOverrides({
      _global: { cacheRam: 8192 },
    });
    invalidateCache();

    const q4 = resolvePreset("qwen3.5-9b-q4km")!;
    const q8 = resolvePreset("qwen3.5-9b-q8")!;
    expect(q4.cacheRam).toBe(8192);
    expect(q8.cacheRam).toBe(8192);
  });

  it("preset-specific overrides take precedence over global", () => {
    saveOverrides({
      _global: { cacheRam: 8192 },
      "qwen3.5-9b-q4km": { cacheRam: 32768 },
    });
    invalidateCache();

    const q4 = resolvePreset("qwen3.5-9b-q4km")!;
    const q8 = resolvePreset("qwen3.5-9b-q8")!;
    expect(q4.cacheRam).toBe(32768); // preset-specific wins
    expect(q8.cacheRam).toBe(8192);  // global applies
  });

  it("does not override non-whitelisted fields", () => {
    saveOverrides({
      "qwen3.5-9b-q4km": { id: "hacked", modelPath: "/evil" } as any,
    });
    invalidateCache();

    const resolved = resolvePreset("qwen3.5-9b-q4km")!;
    expect(resolved.id).toBe("qwen3.5-9b-q4km"); // not overridden
    expect(resolved.modelPath).toContain("Qwen3.5-9B-Q4_K_M"); // not overridden
  });

  it("skips overrides for remote presets", () => {
    const before = resolvePreset("synthetic-qwen3.5-397b")!;
    const baseContextSize = before.contextSize;

    saveOverrides({
      "synthetic-qwen3.5-397b": { contextSize: 1024 },
    });
    invalidateCache();

    const resolved = resolvePreset("synthetic-qwen3.5-397b")!;
    // Override of 1024 must NOT be applied to a remote preset; resolve should
    // return whatever the bridge produced (base value, sourced from SQLite).
    expect(resolved.contextSize).toBe(baseContextSize);
    expect(resolved.contextSize).not.toBe(1024);
  });

  it("returns undefined for unknown preset", () => {
    expect(resolvePreset("nonexistent")).toBeUndefined();
  });
});

describe("resolvePreset + presetToArgs integration", () => {
  it("overriding nativeToolCalling=false re-enables spec-decoding (non-mmproj preset)", () => {
    // Use omnicoder-9b-q8 (no mmproj) — the mmproj guard independently blocks
    // spec-decode on vision presets regardless of nativeToolCalling.
    saveOverrides({
      "omnicoder-9b-q8": { nativeToolCalling: false },
    });
    invalidateCache();

    const resolved = resolvePreset("omnicoder-9b-q8")!;
    const args = presetToArgs(resolved);

    // With nativeToolCalling=false and no mmproj, spec-decoding should be present
    expect(args).toContain("--spec-type");
    expect(args).toContain("--spec-ngram-size-n");
    expect(args).toContain("--draft-min");
    expect(args).toContain("--draft");
  });

  it("overriding autoFit=true emits --fit", () => {
    saveOverrides({
      "qwen3.5-9b-q4km": { autoFit: true },
    });
    invalidateCache();

    const resolved = resolvePreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(resolved);
    expect(args).toContain("--fit");
    expect(args).not.toContain("--cpu-moe");
  });

  it("overriding cacheRam changes --cache-ram value", () => {
    saveOverrides({
      "qwen3.5-9b-q4km": { cacheRam: 4096 },
    });
    invalidateCache();

    const resolved = resolvePreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(resolved);
    const idx = args.indexOf("--cache-ram");
    expect(idx).not.toBe(-1);
    expect(args[idx + 1]).toBe("4096");
  });
});

describe("validateOverrides", () => {
  it("rejects autoFit + cpuMoe together", () => {
    expect(validateOverrides({ autoFit: true, cpuMoe: true })).toBeTruthy();
  });

  it("rejects ubatchSize > batchSize", () => {
    expect(validateOverrides({ batchSize: 256, ubatchSize: 512 })).toBeTruthy();
  });

  it("rejects gpuLayers out of range", () => {
    expect(validateOverrides({ gpuLayers: -1 })).toBeTruthy();
    expect(validateOverrides({ gpuLayers: 1000 })).toBeTruthy();
  });

  it("accepts valid overrides", () => {
    expect(validateOverrides({ cacheRam: 16384, threads: 8 })).toBeNull();
    expect(validateOverrides({ gpuLayers: 40 })).toBeNull();
    expect(validateOverrides({})).toBeNull();
  });
});

describe("active preset persistence", () => {
  it("returns null when no active preset is saved", () => {
    expect(getActivePresetId()).toBeNull();
  });

  it("persists and retrieves active preset ID", () => {
    setActivePresetId("qwen3.5-9b-q4km");
    invalidateCache(); // force re-read from disk
    expect(getActivePresetId()).toBe("qwen3.5-9b-q4km");
  });

  it("does not interfere with per-preset overrides", () => {
    saveOverrides({
      "qwen3.5-9b-q4km": { gpuLayers: 33 },
    });
    invalidateCache();

    setActivePresetId("qwen3.5-9b-q8");
    invalidateCache();

    // Override still intact
    const all = loadOverrides();
    expect((all["qwen3.5-9b-q4km"] as any)?.gpuLayers).toBe(33);
    expect(getActivePresetId()).toBe("qwen3.5-9b-q8");
  });
});
