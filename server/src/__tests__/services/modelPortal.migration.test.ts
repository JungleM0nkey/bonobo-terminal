/**
 * Tests for Cluster B-2 — one-shot migration of legacy bare-path
 * `installed_models` rows into the `<owner>_<repo>/` subdir layout.
 *
 * B-1 put every NEW download under `MODELS_DIR/<owner>_<repo>/<file>`, but rows
 * that predate B-1 still hold bare-filename paths at `MODELS_DIR/<file>`. Those
 * rows keep working, but they remain exposed to the original basename-collision
 * bug if the user re-installs from a different repo with the same basename.
 *
 * `migrateModelsToSubdirs` walks every installed row, moves each bare-path
 * file into a repo-namespaced subdir, rewrites the row's paths + preset entry,
 * and records a sentinel file so the migration never runs twice.
 *
 * Atomicity: per-row try/catch with rollback — if any file-move inside a row
 * fails, the files already moved for THAT row are moved back and the DB row
 * stays untouched. Other rows proceed independently.
 *
 * The sentinel is ALWAYS created after the run (even if every row failed) so
 * the migration doesn't chew cycles every boot on a persistently-broken row.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  migrateModelsToSubdirs,
  __setModelsDirForTest,
  __setHFPresetsPathForTest,
  __setSentinelPathForTest,
  _resetMigrationStateForTests,
} from "../../services/modelPortal.js";
import {
  __setDbPathForTest,
  upsertInstalledModel,
  listInstalledModels,
  getInstalledModel,
} from "../../services/stores/modelPortalStore.js";
import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";

/** Write some bytes at `path`, making parent dirs as needed. */
function writeAt(path: string, bytes = "dummy"): string {
  const dir = path.substring(0, path.lastIndexOf("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, bytes);
  return path;
}

function baseInstalled(overrides: Partial<InstalledModel> = {}): InstalledModel {
  return {
    repoId: "owner/RepoA",
    filename: "model.gguf",
    commitSha: "a".repeat(40),
    blobSha256: "b".repeat(64),
    sizeBytes: 1_000_000,
    modelPath: "/PLACEHOLDER/model.gguf",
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
    presetId: "hf-owner-repoa-model-gguf",
    installedAt: 1_700_000_000_000,
    lastCheckedAt: null,
    ...overrides,
  };
}

function basePreset(overrides: Partial<HFPreset> = {}): HFPreset {
  return {
    id: "hf-owner-repoa-model-gguf",
    label: "RepoA",
    description: "",
    modelPath: "/PLACEHOLDER/model.gguf",
    contextSize: 4096,
    flashAttention: true,
    jinja: false,
    noContextShift: false,
    ...overrides,
  };
}

describe("migrateModelsToSubdirs", () => {
  let tmp: string;
  let modelsDir: string;
  let presetsPath: string;
  let sentinelPath: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "b2-migrate-"));
    modelsDir = mkdtempSync(join(tmp, "models-"));
    presetsPath = join(tmp, "hf-presets.json");
    sentinelPath = join(tmp, ".models-namespaced");
    __setModelsDirForTest(modelsDir);
    __setHFPresetsPathForTest(presetsPath);
    __setSentinelPathForTest(sentinelPath);
    __setDbPathForTest(join(tmp, "portal.db"));
    saveJson<HFPreset[]>(presetsPath, []);
    _resetMigrationStateForTests();
  });

  afterEach(() => {
    __setModelsDirForTest(null);
    __setHFPresetsPathForTest(null);
    __setSentinelPathForTest(null);
    _resetMigrationStateForTests();
  });

  // ────────────────────────────────────────────────────────────────
  // 1. Happy path — two bare-filename rows get migrated.
  // ────────────────────────────────────────────────────────────────
  it("moves bare-filename installs into <owner>_<repo>/ subdirs, updates DB + preset, writes sentinel", async () => {
    const barePathA = writeAt(join(modelsDir, "a-model.gguf"));
    const barePathB = writeAt(join(modelsDir, "b-model.gguf"));

    upsertInstalledModel(
      baseInstalled({
        repoId: "alpha/FirstRepo",
        filename: "a-model.gguf",
        modelPath: barePathA,
        presetId: "hf-alpha-firstrepo",
      }),
    );
    upsertInstalledModel(
      baseInstalled({
        repoId: "beta/SecondRepo",
        filename: "b-model.gguf",
        modelPath: barePathB,
        presetId: "hf-beta-secondrepo",
      }),
    );
    saveJson<HFPreset[]>(presetsPath, [
      basePreset({ id: "hf-alpha-firstrepo", modelPath: barePathA }),
      basePreset({ id: "hf-beta-secondrepo", modelPath: barePathB }),
    ]);

    const result = await migrateModelsToSubdirs();

    expect(result.migrated).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.alreadyMigrated).toBe(0);

    // Files physically moved.
    const newA = join(modelsDir, "alpha_FirstRepo", "a-model.gguf");
    const newB = join(modelsDir, "beta_SecondRepo", "b-model.gguf");
    expect(existsSync(newA)).toBe(true);
    expect(existsSync(newB)).toBe(true);
    expect(existsSync(barePathA)).toBe(false);
    expect(existsSync(barePathB)).toBe(false);

    // DB rows rewritten.
    const rowA = getInstalledModel("alpha/FirstRepo", "a-model.gguf");
    expect(rowA?.modelPath).toBe(newA);
    const rowB = getInstalledModel("beta/SecondRepo", "b-model.gguf");
    expect(rowB?.modelPath).toBe(newB);

    // Preset entries rewritten.
    const presets = loadJson<HFPreset[]>(presetsPath, []);
    expect(presets.find((p) => p.id === "hf-alpha-firstrepo")?.modelPath).toBe(newA);
    expect(presets.find((p) => p.id === "hf-beta-secondrepo")?.modelPath).toBe(newB);

    // Sentinel created.
    expect(existsSync(sentinelPath)).toBe(true);

    // Second invocation is a pure no-op (sentinel guard).
    _resetMigrationStateForTests();
    const second = await migrateModelsToSubdirs();
    expect(second.migrated).toBe(0);
    expect(second.skipped).toBe(0);
  });

  // ────────────────────────────────────────────────────────────────
  // 2. Mixed state — bare, already-migrated, and out-of-tree rows.
  // ────────────────────────────────────────────────────────────────
  it("migrates bare rows, skips already-migrated rows, warns on out-of-tree rows", async () => {
    // (a) bare — should migrate
    const bare = writeAt(join(modelsDir, "bare.gguf"));
    upsertInstalledModel(
      baseInstalled({
        repoId: "own/A",
        filename: "bare.gguf",
        modelPath: bare,
        presetId: "hf-own-a",
      }),
    );

    // (b) already nested — should be left alone
    const nestedDir = join(modelsDir, "own_B");
    mkdirSync(nestedDir, { recursive: true });
    const nested = writeAt(join(nestedDir, "nested.gguf"));
    upsertInstalledModel(
      baseInstalled({
        repoId: "own/B",
        filename: "nested.gguf",
        modelPath: nested,
        presetId: "hf-own-b",
      }),
    );

    // (c) out-of-tree — row's modelPath is NOT under MODELS_DIR. Skip + warn.
    const outOfTree = writeAt(join(tmp, "strange", "weird.gguf"));
    upsertInstalledModel(
      baseInstalled({
        repoId: "own/C",
        filename: "weird.gguf",
        modelPath: outOfTree,
        presetId: "hf-own-c",
      }),
    );

    saveJson<HFPreset[]>(presetsPath, [
      basePreset({ id: "hf-own-a", modelPath: bare }),
      basePreset({ id: "hf-own-b", modelPath: nested }),
      basePreset({ id: "hf-own-c", modelPath: outOfTree }),
    ]);

    const result = await migrateModelsToSubdirs();

    expect(result.migrated).toBe(1);
    expect(result.alreadyMigrated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(0);

    // (a) moved
    const movedA = join(modelsDir, "own_A", "bare.gguf");
    expect(existsSync(movedA)).toBe(true);
    expect(existsSync(bare)).toBe(false);
    expect(getInstalledModel("own/A", "bare.gguf")?.modelPath).toBe(movedA);

    // (b) untouched
    expect(existsSync(nested)).toBe(true);
    expect(getInstalledModel("own/B", "nested.gguf")?.modelPath).toBe(nested);

    // (c) untouched, row path unchanged
    expect(existsSync(outOfTree)).toBe(true);
    expect(getInstalledModel("own/C", "weird.gguf")?.modelPath).toBe(outOfTree);

    expect(existsSync(sentinelPath)).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // 3. Partial failure — one row's file is missing; that row fails,
  //    others migrate, sentinel still lands.
  // ────────────────────────────────────────────────────────────────
  it("isolates failures per row and still writes the sentinel", async () => {
    const goodPath = writeAt(join(modelsDir, "good.gguf"));
    const brokenPath = join(modelsDir, "broken.gguf");
    // Row claims this file exists, but it physically doesn't.
    writeAt(brokenPath);
    unlinkSync(brokenPath); // now row's modelPath is dangling

    upsertInstalledModel(
      baseInstalled({
        repoId: "good/One",
        filename: "good.gguf",
        modelPath: goodPath,
        presetId: "hf-good-one",
      }),
    );
    upsertInstalledModel(
      baseInstalled({
        repoId: "broken/Two",
        filename: "broken.gguf",
        modelPath: brokenPath,
        presetId: "hf-broken-two",
      }),
    );
    saveJson<HFPreset[]>(presetsPath, [
      basePreset({ id: "hf-good-one", modelPath: goodPath }),
      basePreset({ id: "hf-broken-two", modelPath: brokenPath }),
    ]);

    const result = await migrateModelsToSubdirs();

    expect(result.migrated).toBe(1);
    expect(result.failed).toBe(1);

    // Good row migrated.
    const movedGood = join(modelsDir, "good_One", "good.gguf");
    expect(existsSync(movedGood)).toBe(true);
    expect(getInstalledModel("good/One", "good.gguf")?.modelPath).toBe(movedGood);

    // Broken row untouched in DB — path still the dangling original.
    expect(getInstalledModel("broken/Two", "broken.gguf")?.modelPath).toBe(brokenPath);

    // Sentinel still created so migration doesn't keep re-running.
    expect(existsSync(sentinelPath)).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // 4. mmproj + split parts — all companions move together and DB
  //    JSON columns round-trip correctly.
  // ────────────────────────────────────────────────────────────────
  it("moves mmproj + split parts together, keeps the splitParts JSON column accurate", async () => {
    const primary = writeAt(join(modelsDir, "big-00001-of-00003.gguf"));
    const part2 = writeAt(join(modelsDir, "big-00002-of-00003.gguf"));
    const part3 = writeAt(join(modelsDir, "big-00003-of-00003.gguf"));
    const mmproj = writeAt(join(modelsDir, "mmproj-big-f16.gguf"));

    upsertInstalledModel(
      baseInstalled({
        repoId: "vendor/BigVision",
        filename: "big-00001-of-00003.gguf",
        modelPath: primary,
        mmprojPath: mmproj,
        splitParts: [primary, part2, part3],
        presetId: "hf-vendor-big",
      }),
    );
    saveJson<HFPreset[]>(presetsPath, [
      basePreset({
        id: "hf-vendor-big",
        modelPath: primary,
        mmproj,
        vision: true,
      }),
    ]);

    const result = await migrateModelsToSubdirs();
    expect(result.migrated).toBe(1);
    expect(result.failed).toBe(0);

    const repoDir = join(modelsDir, "vendor_BigVision");
    const newPrimary = join(repoDir, "big-00001-of-00003.gguf");
    const newPart2 = join(repoDir, "big-00002-of-00003.gguf");
    const newPart3 = join(repoDir, "big-00003-of-00003.gguf");
    const newMmproj = join(repoDir, "mmproj-big-f16.gguf");

    for (const p of [newPrimary, newPart2, newPart3, newMmproj]) {
      expect(existsSync(p)).toBe(true);
    }
    // Originals are gone.
    for (const p of [primary, part2, part3, mmproj]) {
      expect(existsSync(p)).toBe(false);
    }

    const row = getInstalledModel("vendor/BigVision", "big-00001-of-00003.gguf")!;
    expect(row.modelPath).toBe(newPrimary);
    expect(row.mmprojPath).toBe(newMmproj);
    expect(row.splitParts).toEqual([newPrimary, newPart2, newPart3]);

    const presets = loadJson<HFPreset[]>(presetsPath, []);
    const p = presets.find((x) => x.id === "hf-vendor-big")!;
    expect(p.modelPath).toBe(newPrimary);
    expect(p.mmproj).toBe(newMmproj);
  });

  // ────────────────────────────────────────────────────────────────
  // 5. Sentinel-guard — pre-exists means pure no-op, no listInstalled.
  // ────────────────────────────────────────────────────────────────
  it("is a pure no-op when the sentinel already exists", async () => {
    // Pre-create the sentinel.
    writeFileSync(sentinelPath, JSON.stringify({ migratedAt: Date.now() }));

    // Put a row that would normally migrate. If the guard misfires, this file
    // would get moved — so verifying it's still at the original location is a
    // reliable signal.
    const barePath = writeAt(join(modelsDir, "guard-test.gguf"));
    upsertInstalledModel(
      baseInstalled({
        repoId: "guard/Repo",
        filename: "guard-test.gguf",
        modelPath: barePath,
        presetId: "hf-guard-repo",
      }),
    );
    saveJson<HFPreset[]>(presetsPath, [
      basePreset({ id: "hf-guard-repo", modelPath: barePath }),
    ]);

    const result = await migrateModelsToSubdirs();

    expect(result.migrated).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.alreadyMigrated).toBe(0);

    // Nothing moved.
    expect(existsSync(barePath)).toBe(true);
    expect(getInstalledModel("guard/Repo", "guard-test.gguf")?.modelPath).toBe(barePath);

    // Row count unchanged.
    expect(listInstalledModels()).toHaveLength(1);
  });
});
