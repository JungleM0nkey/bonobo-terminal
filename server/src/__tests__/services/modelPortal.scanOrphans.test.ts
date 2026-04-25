/**
 * Tests for `reconcileModels` (neé scanModelsDir).
 *
 * The reconcile walks MODELS_DIR in three passes:
 *   1. Prune — presets whose modelPath is missing on disk are dropped
 *      along with their installed_models rows.
 *   2. Adopt — files matching an existing preset's modelPath get a stub
 *      installed_models row (legacy path for pre-auto-register presets).
 *   3. Auto-register — bare GGUFs with no matching preset get a minted
 *      HFPreset (`local/<parent-dir>`) and installed_models row via
 *      parseGgufLocal + presetIdFor.
 *
 * Non-GGUF files are ignored. Companion files (mmproj siblings, split
 * parts, preset-only mmproj paths) are skipped before bucketing so they
 * don't race with their primary into the auto-register pass.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  reconcileModels,
  __setModelsDirForTest,
  __setHFPresetsPathForTest,
} from "../../services/modelPortal.js";
import {
  __setDbPathForTest,
  listInstalledModels,
  upsertInstalledModel,
} from "../../services/stores/modelPortalStore.js";
import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";

function makeInstalled(overrides: Partial<InstalledModel>): InstalledModel {
  return {
    repoId: "test/repo",
    filename: "model.gguf",
    commitSha: "a".repeat(40),
    blobSha256: "b".repeat(64),
    sizeBytes: 1_000_000,
    modelPath: "/nowhere/model.gguf",
    mmprojPath: null,
    splitParts: null,
    ggufMetadata: {
      architecture: "llama",
      contextLength: 4096,
      parameterCount: null,
      chatTemplate: null,
      quantization: "Q4_K_M",
      hasVision: false,
    },
    presetId: "hf-test-repo-model",
    installedAt: Date.now(),
    lastCheckedAt: null,
    ...overrides,
  };
}

function touch(dir: string, name: string): string {
  const p = join(dir, name);
  writeFileSync(p, "dummy");
  return p;
}

describe("reconcileModels — adopt / auto-register / prune", () => {
  let modelsDir: string;
  let presetsPath: string;

  beforeEach(() => {
    const tmp = mkdtempSync(join(tmpdir(), "scan-"));
    modelsDir = mkdtempSync(join(tmp, "models-"));
    presetsPath = join(tmp, "hf-presets.json");
    __setModelsDirForTest(modelsDir);
    __setHFPresetsPathForTest(presetsPath);
    __setDbPathForTest(join(tmp, "portal.db"));
    saveJson<HFPreset[]>(presetsPath, []);
  });

  it("does not list an mmproj companion referenced by an installed row", async () => {
    const primaryPath = touch(modelsDir, "vision-Q4_K_M.gguf");
    const mmprojPath = touch(modelsDir, "mmproj-vision-f16.gguf");

    upsertInstalledModel(
      makeInstalled({
        repoId: "owner/VisionGGUF",
        filename: "vision-Q4_K_M.gguf",
        modelPath: primaryPath,
        mmprojPath,
      }),
    );

    const { orphans } = await reconcileModels();
    expect(orphans).toEqual([]);
  });

  it("does not list split parts listed in an installed row's splitParts", async () => {
    const primaryPath = touch(modelsDir, "big-00001-of-00005.gguf");
    const part2 = touch(modelsDir, "big-00002-of-00005.gguf");
    const part3 = touch(modelsDir, "big-00003-of-00005.gguf");
    const part4 = touch(modelsDir, "big-00004-of-00005.gguf");
    const part5 = touch(modelsDir, "big-00005-of-00005.gguf");

    upsertInstalledModel(
      makeInstalled({
        repoId: "owner/BigGGUF",
        filename: "big-00001-of-00005.gguf",
        modelPath: primaryPath,
        splitParts: [primaryPath, part2, part3, part4, part5],
      }),
    );

    const { orphans } = await reconcileModels();
    expect(orphans).toEqual([]);
  });

  it("auto-registers a bare GGUF under MODELS_DIR as local/<filename-stem>", async () => {
    const strayPath = touch(modelsDir, "random-stray-Q8_0.gguf");

    const { adopted, autoRegistered, orphans } = await reconcileModels();
    expect(adopted).toBe(0);
    expect(autoRegistered).toBe(1);
    expect(orphans).toEqual([]);

    const rows = listInstalledModels();
    expect(rows).toHaveLength(1);
    expect(rows[0].repoId).toBe("local/random-stray-Q8_0");
    expect(rows[0].modelPath).toBe(strayPath);

    const presets = loadJson<HFPreset[]>(presetsPath, []);
    expect(presets).toHaveLength(1);
    expect(presets[0].modelPath).toBe(strayPath);
  });

  it("auto-registers a bare GGUF in a subdir as local/<parent-dir>", async () => {
    const { mkdirSync } = require("fs") as typeof import("fs");
    const subDir = join(modelsDir, "mymodel");
    mkdirSync(subDir);
    const p = touch(subDir, "foo-Q4_K_M.gguf");

    const { autoRegistered } = await reconcileModels();
    expect(autoRegistered).toBe(1);

    const rows = listInstalledModels();
    expect(rows[0].repoId).toBe("local/mymodel");
    expect(rows[0].modelPath).toBe(p);
  });

  it("pairs an mmproj sibling when auto-registering", async () => {
    const { mkdirSync } = require("fs") as typeof import("fs");
    const subDir = join(modelsDir, "vision");
    mkdirSync(subDir);
    const primary = touch(subDir, "vision-Q4_K_M.gguf");
    const mm = touch(subDir, "mmproj-vision-f16.gguf");

    const { autoRegistered, orphans } = await reconcileModels();
    expect(autoRegistered).toBe(1);
    expect(orphans).toEqual([]);

    const rows = listInstalledModels();
    expect(rows).toHaveLength(1);
    expect(rows[0].modelPath).toBe(primary);
    expect(rows[0].mmprojPath).toBe(mm);
  });

  it("ignores non-GGUF files entirely", async () => {
    touch(modelsDir, "notes.txt");
    touch(modelsDir, "weights.safetensors");
    touch(modelsDir, "README.md");

    const { adopted, autoRegistered, orphans } = await reconcileModels();
    expect(adopted).toBe(0);
    expect(autoRegistered).toBe(0);
    expect(orphans).toEqual([]);
  });

  it("does not list a preset-only mmproj (no installed_models row but preset lists it)", async () => {
    const primaryPath = touch(modelsDir, "vision-Q4_K_M.gguf");
    const mmprojPath = touch(modelsDir, "mmproj-preset-only-f16.gguf");

    const preset: HFPreset = {
      id: "hf-vision-preset",
      label: "Vision",
      description: "Test preset with mmproj",
      modelPath: primaryPath,
      contextSize: 4096,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
      mmproj: mmprojPath,
      vision: true,
    };
    saveJson<HFPreset[]>(presetsPath, [preset]);

    const { adopted, orphans } = await reconcileModels();
    // Primary gets adopted; mmproj is a known companion, so neither is an orphan.
    expect(adopted).toBe(1);
    expect(orphans).toEqual([]);
  });

  it("preserves adoption for preset-matched primaries alongside bare orphans", async () => {
    const primaryPath = touch(modelsDir, "m-Q4_K_M.gguf");
    const mmprojPath = touch(modelsDir, "mmproj-m-f16.gguf");
    const bare = touch(modelsDir, "unrelated-Q4.gguf");

    const preset: HFPreset = {
      id: "hf-m-preset",
      label: "M",
      description: "",
      modelPath: primaryPath,
      contextSize: 4096,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
      mmproj: mmprojPath,
      vision: true,
    };
    saveJson<HFPreset[]>(presetsPath, [preset]);

    const { adopted, autoRegistered, orphans } = await reconcileModels();
    expect(adopted).toBe(1);
    expect(autoRegistered).toBe(1);
    expect(orphans).toEqual([]);

    const rows = listInstalledModels();
    const byPath = Object.fromEntries(rows.map((r) => [r.modelPath, r]));
    expect(byPath[bare].repoId).toBe("local/unrelated-Q4");
  });

  it("prunes presets whose modelPath is missing on disk and their installed rows", async () => {
    const preset: HFPreset = {
      id: "hf-gone-preset",
      label: "Gone",
      description: "",
      modelPath: join(modelsDir, "gone.gguf"), // never created
      contextSize: 4096,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
    };
    saveJson<HFPreset[]>(presetsPath, [preset]);
    upsertInstalledModel(
      makeInstalled({
        repoId: "owner/Gone",
        filename: "gone.gguf",
        modelPath: preset.modelPath,
        presetId: preset.id,
      }),
    );

    const { prunedPresets } = await reconcileModels();
    expect(prunedPresets).toBe(1);

    const presets = loadJson<HFPreset[]>(presetsPath, []);
    expect(presets).toEqual([]);

    const rows = listInstalledModels();
    expect(rows).toEqual([]);
  });
});
