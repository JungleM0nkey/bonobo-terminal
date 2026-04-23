/**
 * Tests for `scanModelsDir`'s orphan classification.
 *
 * The scan walks MODELS_DIR and splits every `.gguf` file into one of three
 * buckets: already indexed (no-op), preset-matched (adopt into the installed
 * table), or orphan (no DB row and no matching preset). The original
 * implementation classified every `.gguf` filename it didn't recognize as an
 * orphan — including legitimate companion files (mmproj siblings, split
 * parts, and preset-only mmproj paths). This regression-tests the fix that
 * skips those companions before bucketing.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  scanModelsDir,
  __setModelsDirForTest,
  __setHFPresetsPathForTest,
} from "../../services/modelPortal.js";
import {
  __setDbPathForTest,
  upsertInstalledModel,
} from "../../services/stores/modelPortalStore.js";
import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { saveJson } from "../../utils/jsonFileStore.js";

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

describe("scanModelsDir — orphan classification", () => {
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

    const { orphans } = await scanModelsDir();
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

    const { orphans } = await scanModelsDir();
    expect(orphans).toEqual([]);
  });

  it("lists a genuine orphan .gguf with no DB row or preset", async () => {
    const orphanPath = touch(modelsDir, "random-stray-Q8_0.gguf");

    const { adopted, orphans } = await scanModelsDir();
    expect(adopted).toBe(0);
    expect(orphans).toEqual([orphanPath]);
  });

  it("ignores non-GGUF files entirely (neither adopted nor orphaned)", async () => {
    touch(modelsDir, "notes.txt");
    touch(modelsDir, "weights.safetensors");
    touch(modelsDir, "README.md");
    const orphanPath = touch(modelsDir, "stray.gguf");

    const { adopted, orphans } = await scanModelsDir();
    expect(adopted).toBe(0);
    expect(orphans).toEqual([orphanPath]);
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

    const { adopted, orphans } = await scanModelsDir();
    // Primary gets adopted; mmproj is a known companion, so neither is an orphan.
    expect(adopted).toBe(1);
    expect(orphans).toEqual([]);
  });

  it("preserves adoption for preset-matched primaries alongside companions", async () => {
    const primaryPath = touch(modelsDir, "m-Q4_K_M.gguf");
    const mmprojPath = touch(modelsDir, "mmproj-m-f16.gguf");
    const orphanPath = touch(modelsDir, "unrelated-Q4.gguf");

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

    const { adopted, orphans } = await scanModelsDir();
    expect(adopted).toBe(1);
    expect(orphans).toEqual([orphanPath]);
  });
});
