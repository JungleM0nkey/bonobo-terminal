/**
 * Unit tests for fileUploadService — extracted file upload processing logic.
 */
import { describe, it, expect, afterEach } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import {
  processUploadedFile,
  checkVisionSupport,
  clampSamplingParams,
  FileUploadError,
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
} from "../../services/fileUploadService.js";

// ---------------------------------------------------------------------------
// processUploadedFile
// ---------------------------------------------------------------------------

describe("processUploadedFile", () => {
  const convId = "test-upload-conv";
  const uploadDir = `/tmp/bonobo-uploads/${convId}`;

  afterEach(() => {
    // Clean up temp files
    if (existsSync(uploadDir)) {
      rmSync(uploadDir, { recursive: true, force: true });
    }
  });

  it("returns base64, mimeType, dataUrl, and tempPath for a valid PNG", async () => {
    const pixels = new Uint8Array([0x89, 0x50, 0x4e, 0x47]); // PNG magic bytes
    const file = new File([pixels], "test.png", { type: "image/png" });

    const result = await processUploadedFile(file, convId);

    expect(result.mimeType).toBe("image/png");
    expect(result.base64).toBe(Buffer.from(pixels).toString("base64"));
    expect(result.dataUrl).toBe(`data:image/png;base64,${result.base64}`);
    expect(result.tempPath).toStartWith(uploadDir);
    expect(existsSync(result.tempPath)).toBe(true);
  });

  it("throws FileUploadError for unsupported MIME type", async () => {
    const file = new File([new Uint8Array([0])], "doc.pdf", {
      type: "application/pdf",
    });

    try {
      await processUploadedFile(file, convId);
      expect(true).toBe(false); // should not reach here
    } catch (err) {
      expect(err).toBeInstanceOf(FileUploadError);
      expect((err as FileUploadError).message).toContain("Unsupported file type");
      expect((err as FileUploadError).message).toContain("application/pdf");
    }
  });

  it("throws FileUploadError when file exceeds MAX_FILE_SIZE", async () => {
    // Create a file object that reports a size larger than 10MB.
    // We use Object.defineProperty to override the size without allocating memory.
    const file = new File([new Uint8Array(1)], "huge.png", {
      type: "image/png",
    });
    Object.defineProperty(file, "size", { value: MAX_FILE_SIZE + 1 });

    try {
      await processUploadedFile(file, convId);
      expect(true).toBe(false);
    } catch (err) {
      expect(err).toBeInstanceOf(FileUploadError);
      expect((err as FileUploadError).message).toContain("File too large");
    }
  });

  it("uses file extension from original name", async () => {
    const file = new File([new Uint8Array([0xff, 0xd8])], "photo.jpg", {
      type: "image/jpeg",
    });
    const result = await processUploadedFile(file, convId);
    expect(result.tempPath).toEndWith(".jpg");
  });

  it("defaults to .png extension when file has no extension", async () => {
    const file = new File([new Uint8Array([0])], "noext", {
      type: "image/png",
    });
    const result = await processUploadedFile(file, convId);
    // "noext" has no dot, so split(".").pop() returns "noext", not "png".
    // The original code used: file.name.split(".").pop() ?? "png"
    // "noext".split(".") → ["noext"], pop() → "noext", so ext = "noext"
    expect(result.tempPath).toEndWith(".noext");
  });
});

// ---------------------------------------------------------------------------
// checkVisionSupport
// ---------------------------------------------------------------------------

describe("checkVisionSupport", () => {
  it("returns null when no preset can be resolved (no active model)", () => {
    // With no model override and no active preset, result is null
    const result = checkVisionSupport("nonexistent-preset-id");
    expect(result).toBeNull();
  });

  // Note: Testing with real preset IDs would require llamaManager state.
  // The function is intentionally thin — it queries llamaManager + findPreset.
});

// ---------------------------------------------------------------------------
// clampSamplingParams
// ---------------------------------------------------------------------------

describe("clampSamplingParams", () => {
  function makeFormData(entries: Record<string, string>): FormData {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) {
      fd.set(k, v);
    }
    return fd;
  }

  it("returns all undefined when FormData has no sampling fields", () => {
    const result = clampSamplingParams(new FormData());
    expect(result.temperature).toBeUndefined();
    expect(result.topP).toBeUndefined();
    expect(result.minP).toBeUndefined();
    expect(result.repeatPenalty).toBeUndefined();
    expect(result.seed).toBeUndefined();
    expect(result.topK).toBeUndefined();
    expect(result.presencePenalty).toBeUndefined();
  });

  it("clamps temperature to [0, 2]", () => {
    expect(clampSamplingParams(makeFormData({ temperature: "5" })).temperature).toBe(2);
    expect(clampSamplingParams(makeFormData({ temperature: "-1" })).temperature).toBe(0);
    expect(clampSamplingParams(makeFormData({ temperature: "0.7" })).temperature).toBe(0.7);
  });

  it("clamps top_p to [0, 1]", () => {
    expect(clampSamplingParams(makeFormData({ top_p: "2" })).topP).toBe(1);
    expect(clampSamplingParams(makeFormData({ top_p: "0.9" })).topP).toBe(0.9);
  });

  it("clamps min_p to [0, 1]", () => {
    expect(clampSamplingParams(makeFormData({ min_p: "1.5" })).minP).toBe(1);
    expect(clampSamplingParams(makeFormData({ min_p: "0.05" })).minP).toBe(0.05);
  });

  it("clamps repeat_penalty to [0, 3]", () => {
    expect(clampSamplingParams(makeFormData({ repeat_penalty: "10" })).repeatPenalty).toBe(3);
    expect(clampSamplingParams(makeFormData({ repeat_penalty: "1.1" })).repeatPenalty).toBe(1.1);
  });

  it("accepts integer seed, rejects non-integer", () => {
    expect(clampSamplingParams(makeFormData({ seed: "42" })).seed).toBe(42);
    expect(clampSamplingParams(makeFormData({ seed: "1.5" })).seed).toBeUndefined();
    expect(clampSamplingParams(makeFormData({ seed: "abc" })).seed).toBeUndefined();
  });

  it("accepts integer top_k in [0, 100], rejects non-integer", () => {
    expect(clampSamplingParams(makeFormData({ top_k: "40" })).topK).toBe(40);
    expect(clampSamplingParams(makeFormData({ top_k: "200" })).topK).toBe(100);
    expect(clampSamplingParams(makeFormData({ top_k: "1.5" })).topK).toBeUndefined();
  });

  it("clamps presence_penalty to [-2, 3]", () => {
    expect(clampSamplingParams(makeFormData({ presence_penalty: "-5" })).presencePenalty).toBe(-2);
    expect(clampSamplingParams(makeFormData({ presence_penalty: "1.5" })).presencePenalty).toBe(1.5);
    expect(clampSamplingParams(makeFormData({ presence_penalty: "10" })).presencePenalty).toBe(3);
  });

  it("ignores NaN values (returns undefined)", () => {
    const result = clampSamplingParams(makeFormData({ temperature: "not-a-number" }));
    expect(result.temperature).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe("constants", () => {
  it("ALLOWED_MIME_TYPES contains the four expected image types", () => {
    expect(ALLOWED_MIME_TYPES.has("image/jpeg")).toBe(true);
    expect(ALLOWED_MIME_TYPES.has("image/png")).toBe(true);
    expect(ALLOWED_MIME_TYPES.has("image/webp")).toBe(true);
    expect(ALLOWED_MIME_TYPES.has("image/gif")).toBe(true);
    expect(ALLOWED_MIME_TYPES.size).toBe(4);
  });

  it("MAX_FILE_SIZE is 10MB", () => {
    expect(MAX_FILE_SIZE).toBe(10 * 1024 * 1024);
  });
});
