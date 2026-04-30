/**
 * Regression: `_cleanupChunks` must remove EasyDL 1.x shard names
 * (`<file>.$$N` and `<file>.$$N$PART`) on cancel/error, not just the
 * legacy `<file>.<N>` names. The original regex `/\.\d+$/` silently left
 * 770 MiB of stale shards behind on every failed install attempt.
 */

import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { downloadManager } from "../../services/downloadManager.js";

let dir: string;
let dest: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dlmgr-cleanup-"));
  dest = join(dir, "Qwen3-0.6B-Q8_0.gguf");
  // Assembled (post-finalize) target file should NOT survive cleanup.
  writeFileSync(dest, "ASSEMBLED");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("DownloadManager._cleanupChunks", () => {
  test("removes EasyDL .$$N shards", () => {
    for (let i = 0; i < 5; i++) {
      writeFileSync(`${dest}.$$${i}`, `chunk-${i}`);
    }
    // Access the private method via brackets — covered by an exported
    // cancelDownload path in production but easier to assert in isolation.
    (downloadManager as unknown as { _cleanupChunks(p: string): void })
      ._cleanupChunks(dest);

    const remaining = readdirSync(dir);
    expect(remaining).toEqual([]);
  });

  test("removes EasyDL .$$N$PART (in-flight chunk) shard", () => {
    writeFileSync(`${dest}.$$0`, "done");
    writeFileSync(`${dest}.$$1$PART`, "in-flight");

    (downloadManager as unknown as { _cleanupChunks(p: string): void })
      ._cleanupChunks(dest);

    expect(existsSync(`${dest}.$$0`)).toBe(false);
    expect(existsSync(`${dest}.$$1$PART`)).toBe(false);
  });

  test("removes legacy .<N> shards (backward compat)", () => {
    writeFileSync(`${dest}.0`, "legacy");
    writeFileSync(`${dest}.1`, "legacy");

    (downloadManager as unknown as { _cleanupChunks(p: string): void })
      ._cleanupChunks(dest);

    expect(existsSync(`${dest}.0`)).toBe(false);
    expect(existsSync(`${dest}.1`)).toBe(false);
  });

  test("does not delete sibling files that don't match the chunk pattern", () => {
    writeFileSync(`${dest}.bak`, "bak");
    writeFileSync(join(dir, "unrelated.gguf"), "other");
    writeFileSync(`${dest}.$$0`, "shard");

    (downloadManager as unknown as { _cleanupChunks(p: string): void })
      ._cleanupChunks(dest);

    expect(existsSync(`${dest}.bak`)).toBe(true);
    expect(existsSync(join(dir, "unrelated.gguf"))).toBe(true);
    expect(existsSync(`${dest}.$$0`)).toBe(false);
  });
});
