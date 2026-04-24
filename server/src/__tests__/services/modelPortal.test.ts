import { describe, it, expect } from "bun:test";
import {
  quantFromFilename,
  detectSplitParts,
  detectMmprojSibling,
  vramFitClassifier,
  parseGgufLocal,
  computeUpdate,
} from "../../services/modelPortal.js";
import { writeFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

describe("modelPortal pure helpers", () => {
  describe("quantFromFilename", () => {
    it("extracts common suffixes", () => {
      expect(quantFromFilename("Qwen3-8B-Q4_K_M.gguf")).toBe("Q4_K_M");
      expect(quantFromFilename("model-IQ3_XXS.gguf")).toBe("IQ3_XXS");
      expect(quantFromFilename("m.Q8_0.gguf")).toBe("Q8_0");
      expect(quantFromFilename("m.MXFP4.gguf")).toBe("MXFP4");
    });
    it("returns 'unknown' when no quant suffix present", () => {
      expect(quantFromFilename("random-name.gguf")).toBe("unknown");
    });
  });

  describe("detectSplitParts", () => {
    it("returns all parts for a split filename", () => {
      const siblings = [
        "m-00001-of-00003.gguf",
        "m-00002-of-00003.gguf",
        "m-00003-of-00003.gguf",
        "unrelated.gguf",
      ];
      expect(detectSplitParts("m-00001-of-00003.gguf", siblings)).toEqual([
        "m-00001-of-00003.gguf",
        "m-00002-of-00003.gguf",
        "m-00003-of-00003.gguf",
      ]);
    });
    it("returns null for non-split filenames", () => {
      expect(detectSplitParts("model.gguf", ["model.gguf"])).toBeNull();
    });
  });

  describe("detectMmprojSibling", () => {
    it("finds mmproj companion in sibling list", () => {
      const siblings = ["model-Q4_K_M.gguf", "mmproj-model-f16.gguf"];
      expect(detectMmprojSibling(siblings)).toBe("mmproj-model-f16.gguf");
    });
    it("returns null when no mmproj present", () => {
      expect(detectMmprojSibling(["m.gguf", "README.md"])).toBeNull();
    });
  });

  describe("vramFitClassifier", () => {
    it("green when model * 1.15 < freeVram", () => {
      expect(vramFitClassifier(4_000_000_000, 6_000_000_000)).toBe("green");
    });
    it("yellow when model * 1.0 < freeVram but not green", () => {
      expect(vramFitClassifier(4_000_000_000, 4_200_000_000)).toBe("yellow");
    });
    it("red when model * 1.0 >= freeVram", () => {
      expect(vramFitClassifier(4_000_000_000, 3_000_000_000)).toBe("red");
    });
    it("returns 'unknown' when freeVram not detectable", () => {
      expect(vramFitClassifier(4_000_000_000, null)).toBe("unknown");
    });
  });
});

describe("parseGgufLocal (integration — real file)", () => {
  it("returns architecture 'unknown' and safe fallbacks on garbage input", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gguf-"));
    const path = join(dir, "garbage.gguf");
    writeFileSync(path, Buffer.from([0x00, 0x01, 0x02, 0x03])); // not a GGUF
    const meta = await parseGgufLocal(path, "garbage-Q4_K_M.gguf");
    expect(meta.architecture).toBe("unknown");
    expect(meta.contextLength).toBe(4096);
    expect(meta.quantization).toBe("Q4_K_M");      // still derived from filename
    expect(meta.hasVision).toBe(false);
  });
});

describe("computeUpdate", () => {
  const installed = {
    repoId: "x/y",
    filename: "y-Q4.gguf",
    commitSha: "A".repeat(40),
    blobSha256: "a".repeat(64),
    sizeBytes: 100,
  };

  it("hasUpdate=false when blob sha256 unchanged (even if repo sha differs)", () => {
    const status = computeUpdate(installed as never, {
      sha: "B".repeat(40),
      blobSha256: installed.blobSha256,
      sizeBytes: 100,
    });
    expect(status.hasUpdate).toBe(false);
  });

  it("hasUpdate=true when blob sha256 differs", () => {
    const status = computeUpdate(installed as never, {
      sha: "B".repeat(40),
      blobSha256: "c".repeat(64),
      sizeBytes: 120,
    });
    expect(status.hasUpdate).toBe(true);
    expect(status.sizeDelta).toBe(20);
  });
});

// The `HF client integration` describe block that previously lived here
// (gated behind `RUN_INTEGRATION = !!process.env.HF_TEST_TOKEN` with silent
// `if (!RUN_INTEGRATION) return;` guards inside each test body) was removed
// on 2026-04-23 as part of Cluster A of the test-suite reliability roadmap.
//
// That gating pattern is the reason the searchModels expand-param bug
// shipped to main despite the suite reporting green: the test that should
// have caught it silently short-circuited when HF_TEST_TOKEN was unset.
//
// Coverage is now split across two files:
//   - modelPortal.searchModels.test.ts / modelPortal.resolveFile.test.ts —
//     deterministic fetch-spy unit tests that run on every `bun test`.
//   - modelPortal.live.ts — opt-in live HF integration tests that fail
//     loudly when HF_TOKEN is unset. Run via `bun run test:live`.
//
// See docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md.
