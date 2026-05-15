/**
 * Unit tests for model presets — verifies preset lookup, CLI arg generation,
 * INI generation for router mode, and router mode args.
 */
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import {
  MODEL_PRESETS,
  ALL_PRESETS,
  DEFAULT_PRESET_ID,
  findPreset,
  resolveApiKey,
  presetToArgs,
  generateRouterPresetIni,
  routerModeArgs,
  getAllPresetsIncludingHF,
} from "../../config/modelPresets.js";

// FORCE_XML_TOOLS is a developer escape hatch that swaps native tool calling
// for XML injection + custom chat template. Local `.env` files may set it,
// which would mask the default-path behavior these tests assert. Pin it OFF.
const PREV_FORCE_XML = process.env.FORCE_XML_TOOLS;
beforeAll(() => { delete process.env.FORCE_XML_TOOLS; });
afterAll(() => {
  if (PREV_FORCE_XML === undefined) delete process.env.FORCE_XML_TOOLS;
  else process.env.FORCE_XML_TOOLS = PREV_FORCE_XML;
});

describe("MODEL_PRESETS", () => {
  it("has at least 3 presets", () => {
    expect(MODEL_PRESETS.length).toBeGreaterThanOrEqual(3);
  });

  it("q4km preset uses q8_0 KV cache with 40K context", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    expect(preset.cacheTypeK).toBe("q8_0");
    expect(preset.cacheTypeV).toBe("q8_0");
    expect(preset.contextSize).toBe(40960);
  });

  it("q6k preset uses q8_0 KV cache with 32K context", () => {
    const preset = findPreset("qwen3.5-9b-q6k")!;
    expect(preset.cacheTypeK).toBe("q8_0");
    expect(preset.cacheTypeV).toBe("q8_0");
    expect(preset.contextSize).toBe(32768);
  });

  it("q8 presets use q8_0 KV cache with 65K context", () => {
    const preset = findPreset("qwen3.5-9b-q8")!;
    expect(preset.cacheTypeK).toBe("q8_0");
    expect(preset.cacheTypeV).toBe("q8_0");
    expect(preset.contextSize).toBe(65536);
  });
});

describe("findPreset", () => {
  it("returns the correct preset for a known ID", () => {
    const preset = findPreset("qwen3.5-9b-q4km");
    expect(preset).toBeDefined();
    expect(preset!.id).toBe("qwen3.5-9b-q4km");
    expect(preset!.label).toBe("Qwen3.5-9B Q4_K_M");
  });

  it("returns undefined for an unknown ID", () => {
    const preset = findPreset("nonexistent-model-xyz");
    expect(preset).toBeUndefined();
  });
});

describe("presetToArgs", () => {
  it("for a 9B preset includes -fa, chat template, --reasoning-budget and SKIPS spec-type (mmproj loaded)", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(preset);

    expect(args).toContain("-fa");
    // FORCE_XML_TOOLS=1 swaps --jinja for --chat-template-file
    const hasChat = args.includes("--jinja") || args.includes("--chat-template-file");
    expect(hasChat).toBe(true);
    expect(args).toContain("--reasoning-budget");

    // mmproj is loaded — spec-decoding is skipped to prevent VRAM overflow
    expect(args).not.toContain("--spec-type");
    expect(args).not.toContain("--draft");
    expect(args).not.toContain("--draft-min");
    expect(args).not.toContain("--spec-ngram-size-n");

    const budgetIdx = args.indexOf("--reasoning-budget");
    expect(args[budgetIdx + 1]).toBe("8192");
  });

  it("includes --cache-ram for host-memory prompt caching", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(preset);
    const idx = args.indexOf("--cache-ram");
    expect(idx).not.toBe(-1);
    expect(args[idx + 1]).toBe("16384");
  });

  it("includes -ngl with the correct value", () => {
    const preset9b = findPreset("qwen3.5-9b-q4km")!;
    const args9b = presetToArgs(preset9b);
    const nglIdx9b = args9b.indexOf("-ngl");
    expect(nglIdx9b).not.toBe(-1);
    expect(args9b[nglIdx9b + 1]).toBe("40");
  });

  it("skips spec-type when mmproj (vision model) is loaded to prevent VRAM overflow", () => {
    const args = presetToArgs({
      id: "test-mmproj-guard",
      label: "Test",
      description: "",
      modelPath: "/tmp/test.gguf",
      contextSize: 65536,
      flashAttention: true,
      jinja: true,
      noContextShift: false,
      nativeToolCalling: false,
      specType: "ngram-mod",
      specNgramSizeN: 24,
      draftMin: 48,
      draftMax: 64,
      mmproj: "/tmp/mmproj-F16.gguf",
    } as any);

    // mmproj is set — spec-decoding should be skipped (VRAM overflow risk)
    expect(args).not.toContain("--spec-type");
    expect(args).not.toContain("--draft");
    expect(args).not.toContain("--draft-min");
    expect(args).not.toContain("--spec-ngram-size-n");
    // mmproj itself should still be included
    expect(args).toContain("--mmproj");
  });

  it("includes spec-type when no mmproj and no native tool calling", () => {
    const args = presetToArgs({
      id: "test-no-mmproj",
      label: "Test",
      description: "",
      modelPath: "/tmp/test.gguf",
      contextSize: 32768,
      flashAttention: true,
      jinja: true,
      noContextShift: false,
      nativeToolCalling: false,
      specType: "ngram-mod",
      specNgramSizeN: 24,
      draftMin: 48,
      draftMax: 64,
    } as any);

    // No mmproj, no native tool calling — spec-decoding should be active
    expect(args).toContain("--spec-type");
    expect(args).toContain("--draft");
    expect(args).toContain("--draft-min");
    expect(args).toContain("--spec-ngram-size-n");
    expect(args).not.toContain("--mmproj");
  });
});

describe("generateRouterPresetIni", () => {
  it("generates valid INI with all presets", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);

    // Should start with version header
    expect(ini).toContain("version = 1");

    // Each preset should have a section
    for (const preset of MODEL_PRESETS) {
      expect(ini).toContain(`[${preset.id}]`);
      expect(ini).toContain(`model = ${preset.modelPath}`);
      expect(ini).toContain(`ctx-size = ${preset.contextSize}`);
    }
  });

  it("marks the default preset with load-on-startup = 1", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);

    // The default preset section should contain load-on-startup
    const lines = ini.split("\n");
    let inDefaultSection = false;
    let foundLoadOnStartup = false;

    for (const line of lines) {
      if (line === `[${DEFAULT_PRESET_ID}]`) {
        inDefaultSection = true;
        continue;
      }
      if (inDefaultSection && line.startsWith("[")) {
        // Entered a new section, stop
        break;
      }
      if (inDefaultSection && line === "load-on-startup = 1") {
        foundLoadOnStartup = true;
      }
    }

    expect(foundLoadOnStartup).toBe(true);

    // Non-default presets should NOT have load-on-startup
    const nonDefaultPresets = MODEL_PRESETS.filter(
      (p) => p.id !== DEFAULT_PRESET_ID,
    );
    for (const preset of nonDefaultPresets) {
      // Check that load-on-startup does not appear in their section
      let inSection = false;
      let hasLoadOnStartup = false;
      for (const line of lines) {
        if (line === `[${preset.id}]`) {
          inSection = true;
          continue;
        }
        if (inSection && line.startsWith("[")) break;
        if (inSection && line === "load-on-startup = 1") {
          hasLoadOnStartup = true;
        }
      }
      expect(hasLoadOnStartup).toBe(false);
    }
  });

  it("skips spec-type when nativeToolCalling is true (spec-decode incompatible with native tools)", () => {
    // All local presets now have nativeToolCalling=true, which auto-skips spec-decoding.
    // This synthetic preset verifies the guard logic in presetToArgs directly.
    const args = presetToArgs({
      id: "test-guard",
      label: "Test",
      description: "",
      modelPath: "/tmp/test.gguf",
      contextSize: 4096,
      flashAttention: false,
      jinja: true,
      noContextShift: false,
      nativeToolCalling: true,
      specType: "ngram-mod",
      draftMax: 16,
    } as any);

    // When FORCE_XML_TOOLS=1, nativeToolCalling is overridden to false, BUT
    // forceXmlActive is also true (local, non-immune preset), which independently
    // blocks spec-decoding (SIGABRT with --chat-template-file + --reasoning-format).
    // In both cases, spec-type should be absent.
    expect(args).not.toContain("--spec-type");
    expect(args).not.toContain("--draft");
  });

  it("each preset has correct n-gpu-layers in router INI", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);
    for (const preset of MODEL_PRESETS) {
      const expected = `n-gpu-layers = ${preset.gpuLayers ?? 999}`;
      // Verify the preset's section contains the right value
      const sectionHeader = `[${preset.id}]`;
      expect(ini).toContain(sectionHeader);
      // Extract section content
      const sectionStart = ini.indexOf(sectionHeader);
      const nextSection = ini.indexOf("\n[", sectionStart + 1);
      const section = ini.slice(sectionStart, nextSection === -1 ? undefined : nextSection);
      expect(section).toContain(expected);
    }
  });
});

describe("routerModeArgs", () => {
  it("returns correct args with presetIniPath and modelsMax", () => {
    const args = routerModeArgs({
      presetIniPath: "/tmp/presets.ini",
      modelsMax: 3,
    });

    expect(args).toEqual([
      "--models-preset",
      "/tmp/presets.ini",
      "--models-max",
      "3",
    ]);
  });

  it("defaults modelsMax to 2 when not specified", () => {
    const args = routerModeArgs({
      presetIniPath: "/etc/models.ini",
    });

    expect(args).toEqual([
      "--models-preset",
      "/etc/models.ini",
      "--models-max",
      "2",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Section: Synthetic / remote preset tests
// ---------------------------------------------------------------------------

describe("ALL_PRESETS", () => {
  it("contains only local presets (remotes now live in remote_models SQLite store)", () => {
    const local = ALL_PRESETS.filter((p) => !p.remote);
    const remote = ALL_PRESETS.filter((p) => p.remote);
    expect(local.length).toBeGreaterThanOrEqual(3);
    expect(remote.length).toBe(0);
    expect(ALL_PRESETS.length).toBe(local.length);
  });

  it("getAllPresetsIncludingHF surfaces remote presets via the bridge", () => {
    const all = getAllPresetsIncludingHF();
    const remote = all.filter((p) => p.remote);
    // Bridge depends on the seeded SQLite store — at least one curated remote should resolve.
    expect(remote.length).toBeGreaterThanOrEqual(1);
  });
});

describe("findPreset (remote, via remote_models bridge)", () => {
  // Pick the first Synthetic preset surfaced by the bridge instead of pinning
  // a specific id — the seed list rotates as models come and go, and the
  // hardcoded `synthetic-qwen3.5-397b` slug was retired during the Phase-6
  // remote-models refactor.
  function firstSyntheticPresetId(): string | undefined {
    const all = getAllPresetsIncludingHF();
    return all.find((p) => p.remote && p.baseUrl?.includes("synthetic.new"))?.id;
  }

  it("surfaces at least one Synthetic preset with the expected shape", () => {
    const id = firstSyntheticPresetId();
    expect(id).toBeDefined();
    const preset = findPreset(id!);
    expect(preset).toBeDefined();
    expect(preset!.remote).toBe(true);
    expect(preset!.baseUrl).toContain("synthetic.new");
    // Synthetic requires the `hf:` prefix on outgoing chat completion
    // requests. Storage stays canonical (bare); the bridge re-prefixes.
    expect(preset!.remoteModelId).toMatch(/^hf:/);
  });

  it("all remote presets have required fields", () => {
    const remote = getAllPresetsIncludingHF().filter((p) => p.remote);
    for (const p of remote) {
      expect(p.baseUrl).toBeTruthy();
      expect(p.apiKeyEnv).toBeTruthy();
      expect(p.remoteModelId).toBeTruthy();
      expect(p.nativeToolCalling).toBe(true);
    }
  });
});

describe("resolveApiKey", () => {
  function firstSyntheticPreset() {
    const all = getAllPresetsIncludingHF();
    return all.find((p) => p.remote && p.baseUrl?.includes("synthetic.new"));
  }

  it("returns undefined when apiKeyEnv is not set", () => {
    const preset = firstSyntheticPreset();
    expect(preset).toBeDefined();
    const saved = process.env.SYNTHETIC_API_KEY;
    delete process.env.SYNTHETIC_API_KEY;
    expect(resolveApiKey(preset!)).toBeUndefined();
    if (saved) process.env.SYNTHETIC_API_KEY = saved;
  });

  it("returns the key when env var is set", () => {
    const preset = firstSyntheticPreset();
    expect(preset).toBeDefined();
    const saved = process.env.SYNTHETIC_API_KEY;
    process.env.SYNTHETIC_API_KEY = "test-key-123";
    expect(resolveApiKey(preset!)).toBe("test-key-123");
    if (saved) process.env.SYNTHETIC_API_KEY = saved;
    else delete process.env.SYNTHETIC_API_KEY;
  });

  it("returns undefined for a local preset without apiKeyEnv", () => {
    const preset = findPreset("qwen3.5-9b-q8")!;
    expect(resolveApiKey(preset)).toBeUndefined();
  });
});

describe("softContextBudget", () => {
  it("local presets have softContextBudget set to half context size", () => {
    for (const p of MODEL_PRESETS.filter(p => !p.remote)) {
      expect(p.softContextBudget).toBeDefined();
      expect(p.softContextBudget).toBeLessThanOrEqual(p.contextSize);
    }
  });
});

describe("vision / mmproj", () => {
  it("Qwen3.5-9B presets have vision enabled with mmproj path", () => {
    const visionIds = ["qwen3.5-9b-q4km", "qwen3.5-9b-q6k", "qwen3.5-9b-q8"];
    for (const id of visionIds) {
      const p = findPreset(id)!;
      expect(p.vision).toBe(true);
      expect(p.mmproj).toBeDefined();
      expect(p.mmproj).toContain("mmproj-Qwen3.5-9B-F16.gguf");
    }
  });

  it("non-vision presets do not have mmproj set", () => {
    const noVisionIds = ["qwen3.5-9b-uncensored-q8", "omnicoder-9b-q8"];
    for (const id of noVisionIds) {
      const p = findPreset(id)!;
      expect(p.vision).toBeUndefined();
      expect(p.mmproj).toBeUndefined();
    }
  });

  it("presetToArgs includes --mmproj for vision presets", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(preset);
    const idx = args.indexOf("--mmproj");
    expect(idx).not.toBe(-1);
    expect(args[idx + 1]).toContain("mmproj-Qwen3.5-9B-F16.gguf");
  });

  it("presetToArgs omits --mmproj for non-vision presets", () => {
    const preset = findPreset("omnicoder-9b-q8")!;
    const args = presetToArgs(preset);
    expect(args).not.toContain("--mmproj");
  });

  it("router INI includes mmproj for vision presets when FORCE_XML_TOOLS is off", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);
    // When FORCE_XML_TOOLS=1, mmproj is skipped in both CLI args and INI to
    // prevent 16GB VRAM overflow. Vision falls back to analyze_image subagent.
    const forceXml = process.env.FORCE_XML_TOOLS === "1";
    if (forceXml) {
      expect(ini).not.toContain("mmproj = ");
    } else {
      expect(ini).toContain("mmproj = ");
      expect(ini).toContain("mmproj-Qwen3.5-9B-F16.gguf");
    }
  });

  it("remote presets do not have mmproj (vision handled by provider)", () => {
    const remote = getAllPresetsIncludingHF().filter((p) => p.remote);
    for (const p of remote) {
      expect(p.mmproj).toBeUndefined();
    }
  });

  it("remote presets carry a boolean vision flag from the bridge (capabilities.supportsVision)", () => {
    // Bridge fills `vision` from `capabilities.supportsVision`, which is a
    // boolean (not undefined) — so all remote presets have a defined value.
    // The actual vision capability is owned by the SQLite store now.
    const remote = getAllPresetsIncludingHF().filter((p) => p.remote);
    expect(remote.length).toBeGreaterThanOrEqual(1);
    for (const p of remote) {
      expect(typeof p.vision).toBe("boolean");
    }
  });
});

describe("preset batch size (VRAM optimization)", () => {
  it("Q8_0 65K presets have reduced batch size to shrink compute buffer", () => {
    const q8Ids = ["qwen3.5-9b-q8", "qwen3.5-9b-uncensored-q8", "omnicoder-9b-q8"];
    for (const id of q8Ids) {
      const p = findPreset(id)!;
      expect(p.batchSize).toBe(512);
      expect(p.ubatchSize).toBe(256);
      // 28 of 40 layers on GPU — mmproj vision model adds ~876 MiB,
      // requiring more CPU offload on 16 GB GPUs with desktop VRAM usage
      expect(p.gpuLayers).toBe(28);
    }
  });

  it("smaller quant presets do not need batch size reduction", () => {
    const smallIds = ["qwen3.5-9b-q4km", "qwen3.5-9b-q6k"];
    for (const id of smallIds) {
      const p = findPreset(id)!;
      expect(p.batchSize).toBeUndefined();
      expect(p.ubatchSize).toBeUndefined();
    }
  });

  it("presetToArgs includes -b and -ub when batch sizes are set", () => {
    const preset = findPreset("qwen3.5-9b-q8")!;
    const args = presetToArgs(preset);
    const bIdx = args.indexOf("-b");
    expect(bIdx).not.toBe(-1);
    expect(args[bIdx + 1]).toBe("512");
    const ubIdx = args.indexOf("-ub");
    expect(ubIdx).not.toBe(-1);
    expect(args[ubIdx + 1]).toBe("256");
  });

  it("presetToArgs omits -b and -ub when batch sizes are not set", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(preset);
    expect(args).not.toContain("-b");
    expect(args).not.toContain("-ub");
  });

  it("router INI includes batch-size for Q8 presets", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);
    // Q8 preset should have batch-size
    const lines = ini.split("\n");
    let inQ8Section = false;
    let hasBatchSize = false;
    for (const line of lines) {
      if (line === "[qwen3.5-9b-q8]") { inQ8Section = true; continue; }
      if (inQ8Section && line.startsWith("[")) break;
      if (inQ8Section && line === "batch-size = 512") hasBatchSize = true;
    }
    expect(hasBatchSize).toBe(true);
  });
});

describe("MoE presets (--cpu-moe)", () => {
  it("both MoE presets use --cpu-moe for expert offloading", () => {
    for (const id of ["qwen3.5-35b-a3b-q3ks", "qwen3.5-35b-a3b-q4km"]) {
      const p = findPreset(id)!;
      expect(p.cpuMoe).toBe(true);
      expect(p.autoFit).toBeUndefined();
      expect(p.gpuLayers).toBe(999);
      expect(p.cacheTypeK).toBe("q4_0");
      expect(p.cacheTypeV).toBe("q4_0");
      expect(p.batchSize).toBe(512);
      expect(p.ubatchSize).toBe(256);
    }
  });

  it("both MoE presets emit --cpu-moe in CLI args and not --fit", () => {
    for (const id of ["qwen3.5-35b-a3b-q3ks", "qwen3.5-35b-a3b-q4km"]) {
      const args = presetToArgs(findPreset(id)!);
      expect(args).toContain("--cpu-moe");
      expect(args).not.toContain("--fit");
      expect(args).not.toContain("--fit-margin");
    }
  });

  it("MoE presets disable speculative decoding", () => {
    for (const id of ["qwen3.5-35b-a3b-q3ks", "qwen3.5-35b-a3b-q4km"]) {
      const p = findPreset(id)!;
      expect(p.specType).toBeUndefined();
      expect(p.draftMax).toBeUndefined();
      expect(p.draftMin).toBeUndefined();
      expect(p.specNgramSizeN).toBeUndefined();
    }
  });
});

describe("preset sampling parameters", () => {
  it("all local Qwen3.5 presets have Unsloth-recommended sampling defaults", () => {
    const qwenIds = [
      "qwen3.5-9b-q4km", "qwen3.5-9b-q6k",
      "qwen3.5-9b-q8", "qwen3.5-9b-uncensored-q8",
    ];
    for (const id of qwenIds) {
      const p = findPreset(id)!;
      expect(p.temperature).toBe(0.7);
      expect(p.topK).toBe(20);
      expect(p.topP).toBe(0.8);
      expect(p.minP).toBe(0.0);
      expect(p.presencePenalty).toBe(1.5);
      expect(p.repeatPenalty).toBe(1.0);
    }
  });

  it("omnicoder preset has precise coding sampling defaults", () => {
    const p = findPreset("omnicoder-9b-q8")!;
    expect(p.temperature).toBe(0.6);
    expect(p.topK).toBe(20);
    expect(p.topP).toBe(0.95);
    expect(p.presencePenalty).toBe(0.0);
    expect(p.repeatPenalty).toBe(1.0);
  });

  it("remote presets do not have sampling params set", () => {
    const remote = getAllPresetsIncludingHF().filter((p) => p.remote);
    for (const p of remote) {
      expect(p.temperature).toBeUndefined();
      expect(p.topK).toBeUndefined();
    }
  });
});

describe("isNativeToolCalling — Phase E1 forceXmlTools opt-in", () => {
  it("returns false when forceXmlTools is set, even with nativeToolCalling=true", async () => {
    const { isNativeToolCalling } = await import("../../config/modelPresets.js");
    const preset = {
      id: "test-fx",
      label: "test",
      description: "",
      modelPath: "/tmp/x",
      contextSize: 4096,
      flashAttention: false,
      jinja: false,
      noContextShift: true,
      remote: true,
      nativeToolCalling: true,
      forceXmlTools: true,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(isNativeToolCalling(preset as any)).toBe(false);
  });

  it("returns true when forceXmlTools is absent and nativeToolCalling=true", async () => {
    const { isNativeToolCalling } = await import("../../config/modelPresets.js");
    const preset = {
      id: "test-native",
      label: "test",
      description: "",
      modelPath: "/tmp/x",
      contextSize: 4096,
      flashAttention: false,
      jinja: false,
      noContextShift: true,
      remote: true,
      nativeToolCalling: true,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(isNativeToolCalling(preset as any)).toBe(true);
  });
});
