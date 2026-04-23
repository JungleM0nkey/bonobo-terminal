/**
 * Tests for `sanitizeRfilename` — the path-traversal guard applied to every
 * Hugging Face `rfilename` before it's used in filesystem or URL path
 * interpolation. See `modelPortal.ts` for rationale.
 */
import { describe, it, expect } from "bun:test";
import { sanitizeRfilename, HFFileError } from "../../services/modelPortal.js";

describe("sanitizeRfilename", () => {
  it("accepts normal GGUF filenames unchanged", () => {
    expect(sanitizeRfilename("model.gguf")).toBe("model.gguf");
    expect(sanitizeRfilename("Qwen3-8B-Q4_K_M.gguf")).toBe("Qwen3-8B-Q4_K_M.gguf");
    expect(sanitizeRfilename("mmproj-model-f16.gguf")).toBe("mmproj-model-f16.gguf");
    expect(sanitizeRfilename("model-00001-of-00003.gguf")).toBe(
      "model-00001-of-00003.gguf",
    );
    // Leading-dot dotfile is unusual for GGUF but not dangerous in itself;
    // it's not a `..` segment.
    expect(sanitizeRfilename(".hidden.gguf")).toBe(".hidden.gguf");
  });

  it("rejects path traversal attempts", () => {
    expect(() => sanitizeRfilename("../../etc/passwd")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("..")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("foo/../../etc/shadow")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("..bar.gguf")).toThrow(HFFileError);
  });

  it("rejects absolute paths", () => {
    expect(() => sanitizeRfilename("/abs/path.gguf")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("/etc/passwd")).toThrow(HFFileError);
  });

  it("rejects subdirs (not yet supported)", () => {
    expect(() => sanitizeRfilename("subdir/file.gguf")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("a/b/c.gguf")).toThrow(HFFileError);
  });

  it("rejects NUL bytes (filesystem truncation vector)", () => {
    expect(() => sanitizeRfilename("\x00.gguf")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("model.gguf\x00.txt")).toThrow(HFFileError);
  });

  it("rejects backslash separators", () => {
    expect(() => sanitizeRfilename("file\\with\\backslash.gguf")).toThrow(HFFileError);
    expect(() => sanitizeRfilename("subdir\\file.gguf")).toThrow(HFFileError);
  });

  it("rejects empty strings", () => {
    expect(() => sanitizeRfilename("")).toThrow(HFFileError);
  });

  it("throws HFFileError distinct from generic Error for catch-site clarity", () => {
    try {
      sanitizeRfilename("../evil");
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(HFFileError);
      expect((err as Error).name).toBe("HFFileError");
      expect((err as Error).message).toContain("unsupported file path");
    }
  });
});
