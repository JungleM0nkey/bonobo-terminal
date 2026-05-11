/**
 * Regression: `cleanupChunks` must remove EasyDL 1.x shard names
 * (`<file>.$$N` and `<file>.$$N$PART`) on cancel/error, not just the
 * legacy `<file>.<N>` names. The original regex `/\.\d+$/` silently left
 * 770 MiB of stale shards behind on every failed install attempt.
 *
 * Ported from the pre-refactor `downloadManager._cleanupChunks` test when
 * F12 retired the legacy shim. Sibling `chunkCleanup.test.ts` covers the
 * `isEasyDLChunkFile` predicate; this file exercises the directory-level
 * cleanup driver.
 */

import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cleanupChunks } from "../../../services/downloadCoordinator/chunkCleanup.js";

let dir: string;
let dest: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chunkcleanup-"));
  dest = join(dir, "Qwen3-0.6B-Q8_0.gguf");
  // Assembled (post-finalize) target file should NOT survive cleanup.
  writeFileSync(dest, "ASSEMBLED");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("cleanupChunks", () => {
  test("removes EasyDL .$$N shards", () => {
    for (let i = 0; i < 5; i++) {
      writeFileSync(`${dest}.$$${i}`, `chunk-${i}`);
    }
    cleanupChunks(dest);

    const remaining = readdirSync(dir);
    expect(remaining).toEqual([]);
  });

  test("removes EasyDL .$$N$PART (in-flight chunk) shard", () => {
    writeFileSync(`${dest}.$$0`, "done");
    writeFileSync(`${dest}.$$1$PART`, "in-flight");

    cleanupChunks(dest);

    expect(existsSync(`${dest}.$$0`)).toBe(false);
    expect(existsSync(`${dest}.$$1$PART`)).toBe(false);
  });

  test("removes legacy .<N> shards (backward compat)", () => {
    writeFileSync(`${dest}.0`, "legacy");
    writeFileSync(`${dest}.1`, "legacy");

    cleanupChunks(dest);

    expect(existsSync(`${dest}.0`)).toBe(false);
    expect(existsSync(`${dest}.1`)).toBe(false);
  });

  test("does not delete sibling files that don't match the chunk pattern", () => {
    writeFileSync(`${dest}.bak`, "bak");
    writeFileSync(join(dir, "unrelated.gguf"), "other");
    writeFileSync(`${dest}.$$0`, "shard");

    cleanupChunks(dest);

    expect(existsSync(`${dest}.bak`)).toBe(true);
    expect(existsSync(join(dir, "unrelated.gguf"))).toBe(true);
    expect(existsSync(`${dest}.$$0`)).toBe(false);
  });
});
