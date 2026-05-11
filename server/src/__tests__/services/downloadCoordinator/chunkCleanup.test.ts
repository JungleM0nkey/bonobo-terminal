/**
 * Regression tests for the EasyDL chunk-file predicate used by the
 * DownloadCoordinator's orphan GC pass. The matcher must cover both the
 * legacy 0.x format (`name.0`, `name.1`) and the 1.x format
 * (`name.$$0`, `name.$$1$PART`) — when the latter was added silently, the
 * coordinator leaked gigabytes of partial files before anyone noticed.
 */

import { describe, it, expect } from "bun:test";
import { isEasyDLChunkFile } from "../../../services/downloadCoordinator/chunkCleanup.js";

describe("isEasyDLChunkFile — EasyDL 0.x format", () => {
  it("matches single-digit chunk index", () => {
    expect(isEasyDLChunkFile("model.gguf.0", "model.gguf")).toBe(true);
    expect(isEasyDLChunkFile("model.gguf.9", "model.gguf")).toBe(true);
  });

  it("matches multi-digit chunk index", () => {
    expect(isEasyDLChunkFile("model.gguf.42", "model.gguf")).toBe(true);
    expect(isEasyDLChunkFile("model.gguf.128", "model.gguf")).toBe(true);
  });
});

describe("isEasyDLChunkFile — EasyDL 1.x format", () => {
  it("matches the $$<n> partial suffix", () => {
    expect(isEasyDLChunkFile("model.gguf.$$0", "model.gguf")).toBe(true);
    expect(isEasyDLChunkFile("model.gguf.$$3", "model.gguf")).toBe(true);
    expect(isEasyDLChunkFile("model.gguf.$$42", "model.gguf")).toBe(true);
  });

  it("matches the $$<n>$PART in-flight suffix", () => {
    expect(isEasyDLChunkFile("model.gguf.$$0$PART", "model.gguf")).toBe(true);
    expect(isEasyDLChunkFile("model.gguf.$$7$PART", "model.gguf")).toBe(true);
  });
});

describe("isEasyDLChunkFile — rejects non-chunk neighbors", () => {
  it("rejects the main file itself", () => {
    expect(isEasyDLChunkFile("model.gguf", "model.gguf")).toBe(false);
  });

  it("rejects unrelated extensions sharing the prefix", () => {
    expect(isEasyDLChunkFile("model.gguf.bak", "model.gguf")).toBe(false);
    expect(isEasyDLChunkFile("model.gguf.tmp", "model.gguf")).toBe(false);
    expect(isEasyDLChunkFile("model.gguf.md5", "model.gguf")).toBe(false);
  });

  it("rejects filenames that merely begin with the base", () => {
    // "model.gguf2" starts with "model.gguf" but doesn't have the chunk dot.
    expect(isEasyDLChunkFile("model.gguf2", "model.gguf")).toBe(false);
    // Different base entirely.
    expect(isEasyDLChunkFile("other.gguf.0", "model.gguf")).toBe(false);
  });

  it("rejects partial $$ matches with extra cruft", () => {
    expect(isEasyDLChunkFile("model.gguf.$$0$other", "model.gguf")).toBe(false);
    expect(isEasyDLChunkFile("model.gguf.$$", "model.gguf")).toBe(false);
    expect(isEasyDLChunkFile("model.gguf.$$abc", "model.gguf")).toBe(false);
  });
});
