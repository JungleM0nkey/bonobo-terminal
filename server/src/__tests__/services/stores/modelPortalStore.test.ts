import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  upsertInstalledModel,
  listInstalledModels,
  getInstalledModel,
  deleteInstalledModel,
  touchLastChecked,
} from "../../../services/stores/modelPortalStore.js";
import type { InstalledModel } from "../../../types/modelPortal.js";

function fixture(overrides: Partial<InstalledModel> = {}): InstalledModel {
  return {
    repoId: "unsloth/Qwen3-8B-GGUF",
    filename: "Qwen3-8B-Q4_K_M.gguf",
    commitSha: "a".repeat(40),
    blobSha256: "b".repeat(64),
    sizeBytes: 5_000_000_000,
    modelPath: "/home/x/models/Qwen3-8B-Q4_K_M.gguf",
    mmprojPath: null,
    splitParts: null,
    ggufMetadata: {
      architecture: "qwen3",
      contextLength: 32768,
      parameterCount: 8_000_000_000,
      chatTemplate: null,
      quantization: "Q4_K_M",
      hasVision: false,
    },
    presetId: "hf-unsloth-qwen3-8b-gguf-q4-k-m",
    installedAt: 1_700_000_000_000,
    lastCheckedAt: null,
    ...overrides,
  };
}

describe("modelPortalStore", () => {
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "mp-"));
    __setDbPathForTest(join(dir, "test.db"));
  });

  it("upsert then list returns the row", () => {
    upsertInstalledModel(fixture());
    const list = listInstalledModels();
    expect(list).toHaveLength(1);
    expect(list[0].repoId).toBe("unsloth/Qwen3-8B-GGUF");
  });

  it("upsert is idempotent on composite key", () => {
    upsertInstalledModel(fixture());
    upsertInstalledModel(fixture({ blobSha256: "c".repeat(64) }));
    const row = getInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf");
    expect(row?.blobSha256).toBe("c".repeat(64));
  });

  it("delete removes the row", () => {
    upsertInstalledModel(fixture());
    deleteInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf");
    expect(listInstalledModels()).toHaveLength(0);
  });

  it("round-trips ggufMetadata and splitParts as JSON", () => {
    upsertInstalledModel(fixture({ splitParts: ["/m/a.gguf", "/m/b.gguf"] }));
    const row = getInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf")!;
    expect(row.splitParts).toEqual(["/m/a.gguf", "/m/b.gguf"]);
    expect(row.ggufMetadata.architecture).toBe("qwen3");
  });

  it("touchLastChecked stamps all rows for a repo and leaves others alone", () => {
    upsertInstalledModel(fixture({ filename: "a-Q4.gguf" }));
    upsertInstalledModel(fixture({ filename: "a-Q5.gguf" }));
    upsertInstalledModel(fixture({
      repoId: "other/repo",
      filename: "x.gguf",
      presetId: "hf-other-repo-x",
    }));

    touchLastChecked("unsloth/Qwen3-8B-GGUF", 9_999);

    const a1 = getInstalledModel("unsloth/Qwen3-8B-GGUF", "a-Q4.gguf")!;
    const a2 = getInstalledModel("unsloth/Qwen3-8B-GGUF", "a-Q5.gguf")!;
    const b1 = getInstalledModel("other/repo", "x.gguf")!;

    expect(a1.lastCheckedAt).toBe(9_999);
    expect(a2.lastCheckedAt).toBe(9_999);
    expect(b1.lastCheckedAt).toBeNull();
  });

  it("touchLastChecked is a no-op for unknown repo", () => {
    upsertInstalledModel(fixture());
    touchLastChecked("does/not/exist", 9_999);
    const row = getInstalledModel("unsloth/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf")!;
    expect(row.lastCheckedAt).toBeNull();
  });
});
