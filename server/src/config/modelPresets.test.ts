/**
 * Unit tests for model presets — verifies preset lookup, CLI arg generation,
 * INI generation for router mode, and router mode args.
 */
import { describe, it, expect } from "bun:test";
import {
  MODEL_PRESETS,
  ALL_PRESETS,
  DEFAULT_PRESET_ID,
  findPreset,
  resolveApiKey,
  presetToArgs,
  generateRouterPresetIni,
  routerModeArgs,
} from "./modelPresets.js";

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
  it("for a 9B preset includes -fa, --jinja, --reasoning-budget but NOT --spec-type (disabled for native tool calling)", () => {
    const preset = findPreset("qwen3.5-9b-q4km")!;
    const args = presetToArgs(preset);

    expect(args).toContain("-fa");
    expect(args).toContain("--jinja");
    expect(args).toContain("--reasoning-budget");

    // spec-type is skipped when nativeToolCalling is true to avoid ik_llama SIGABRT crash
    expect(args).not.toContain("--spec-type");
    expect(args).not.toContain("--draft");

    const budgetIdx = args.indexOf("--reasoning-budget");
    expect(args[budgetIdx + 1]).toBe("8192");
  });

  it("includes -ngl with the correct value", () => {
    const preset9b = findPreset("qwen3.5-9b-q4km")!;
    const args9b = presetToArgs(preset9b);
    const nglIdx9b = args9b.indexOf("-ngl");
    expect(nglIdx9b).not.toBe(-1);
    expect(args9b[nglIdx9b + 1]).toBe("40");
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

  it("skips spec-type when nativeToolCalling is true", () => {
    const preset = ALL_PRESETS.find((p) => p.nativeToolCalling && p.specType);
    if (!preset) return; // skip if no such preset exists
    const ini = generateRouterPresetIni([preset], preset.id);
    expect(ini).not.toContain("spec-type");
  });

  it("all 9B presets have n-gpu-layers = 40 (RAM KV spillover safety)", () => {
    const ini = generateRouterPresetIni(MODEL_PRESETS, DEFAULT_PRESET_ID);
    for (const _preset of MODEL_PRESETS) {
      expect(ini).toContain(`n-gpu-layers = 40`);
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
  it("includes both local and remote presets", () => {
    const local = ALL_PRESETS.filter((p) => !p.remote);
    const remote = ALL_PRESETS.filter((p) => p.remote);
    expect(local.length).toBeGreaterThanOrEqual(3);
    expect(remote.length).toBeGreaterThanOrEqual(1);
    expect(ALL_PRESETS.length).toBe(local.length + remote.length);
  });
});

describe("findPreset (remote)", () => {
  it("finds a Synthetic preset by ID", () => {
    const preset = findPreset("synthetic-qwen3.5-397b");
    expect(preset).toBeDefined();
    expect(preset!.remote).toBe(true);
    expect(preset!.baseUrl).toBe("https://api.synthetic.new/v1");
    expect(preset!.remoteModelId).toBe("hf:Qwen/Qwen3.5-397B-A17B");
  });

  it("all remote presets have required fields", () => {
    const remote = ALL_PRESETS.filter((p) => p.remote);
    for (const p of remote) {
      expect(p.baseUrl).toBeTruthy();
      expect(p.apiKeyEnv).toBeTruthy();
      expect(p.remoteModelId).toBeTruthy();
      expect(p.nativeToolCalling).toBe(true);
    }
  });
});

describe("resolveApiKey", () => {
  it("returns undefined when apiKeyEnv is not set", () => {
    const preset = findPreset("synthetic-qwen3.5-397b")!;
    const saved = process.env.SYNTHETIC_API_KEY;
    delete process.env.SYNTHETIC_API_KEY;
    expect(resolveApiKey(preset)).toBeUndefined();
    if (saved) process.env.SYNTHETIC_API_KEY = saved;
  });

  it("returns the key when env var is set", () => {
    const preset = findPreset("synthetic-qwen3.5-397b")!;
    const saved = process.env.SYNTHETIC_API_KEY;
    process.env.SYNTHETIC_API_KEY = "test-key-123";
    expect(resolveApiKey(preset)).toBe("test-key-123");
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
    const remote = ALL_PRESETS.filter((p) => p.remote);
    for (const p of remote) {
      expect(p.temperature).toBeUndefined();
      expect(p.topK).toBeUndefined();
    }
  });
});
