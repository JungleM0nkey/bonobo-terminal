import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runOrphanCleanup } from "../../../services/downloadCoordinator/orphanCleanup.js";

const SIX_MIN = 6 * 60 * 1000;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "orphan-cleanup-"));
});

afterEach(() => {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
});

function age(filePath: string, ageMs: number): void {
  // utimes sets atime + mtime; we only care about mtime (the cleanup uses mtimeMs).
  const past = (Date.now() - ageMs) / 1000;
  utimesSync(filePath, past, past);
}

describe("runOrphanCleanup", () => {
  it("returns zero counts when root does not exist", () => {
    const result = runOrphanCleanup({
      root: join(root, "missing"),
      knownPaths: new Set(),
    });
    expect(result.scanned).toBe(0);
    expect(result.deleted).toEqual([]);
  });

  it("deletes orphan .part files older than 5 minutes", () => {
    const orphan = join(root, "foo.mp4.part");
    writeFileSync(orphan, "x");
    age(orphan, SIX_MIN);

    const result = runOrphanCleanup({ root, knownPaths: new Set() });
    expect(result.deleted).toEqual([orphan]);
    expect(existsSync(orphan)).toBe(false);
  });

  it("deletes EasyDL chunk files (.0, .1) when their owner is not live", () => {
    const c0 = join(root, "bar.iso.0");
    const c1 = join(root, "bar.iso.1");
    writeFileSync(c0, "a");
    writeFileSync(c1, "b");
    age(c0, SIX_MIN);
    age(c1, SIX_MIN);

    const result = runOrphanCleanup({ root, knownPaths: new Set() });
    expect(result.deleted.sort()).toEqual([c0, c1].sort());
    expect(existsSync(c0)).toBe(false);
    expect(existsSync(c1)).toBe(false);
  });

  it("preserves files belonging to a live coordinator entry", () => {
    const livePart = join(root, "live.gguf.part");
    const liveChunk = join(root, "live.gguf.0");
    writeFileSync(livePart, "a");
    writeFileSync(liveChunk, "b");
    age(livePart, SIX_MIN);
    age(liveChunk, SIX_MIN);

    const result = runOrphanCleanup({
      root,
      knownPaths: new Set([join(root, "live.gguf")]),
    });

    expect(result.deleted).toEqual([]);
    expect(result.preserved).toBe(2);
    expect(existsSync(livePart)).toBe(true);
    expect(existsSync(liveChunk)).toBe(true);
  });

  it("preserves files newer than 5 minutes", () => {
    const young = join(root, "young.mp4.part");
    writeFileSync(young, "a");
    // mtime defaults to now; no `age()` call. Should be preserved.

    const result = runOrphanCleanup({ root, knownPaths: new Set() });
    expect(result.deleted).toEqual([]);
    expect(result.preserved).toBe(1);
    expect(existsSync(young)).toBe(true);
  });

  it("ignores files that are neither .part nor chunk-suffixed", () => {
    const unrelated = join(root, "readme.txt");
    writeFileSync(unrelated, "hi");
    age(unrelated, SIX_MIN);

    const result = runOrphanCleanup({ root, knownPaths: new Set() });
    expect(result.deleted).toEqual([]);
    expect(existsSync(unrelated)).toBe(true);
  });

  it("skips directories whose basename matches the chunk regex", () => {
    // Real-world example: a release like `wt_launcher_linux_1.0.3.40` ends
    // in `.40` and would otherwise be a unlink target.
    const versionDir = join(root, "release_1.0.3.40");
    mkdirSync(versionDir);
    age(versionDir, SIX_MIN);

    const result = runOrphanCleanup({ root, knownPaths: new Set() });
    expect(result.deleted).toEqual([]);
    expect(existsSync(versionDir)).toBe(true);
  });

  it("respects the injected `now` clock for tests", () => {
    const orphan = join(root, "fixed.mp4.part");
    writeFileSync(orphan, "x");
    const realMtime = statSync(orphan).mtimeMs;

    // Pretend the wall clock is exactly 4 minutes after the file was written —
    // still within the protection window, must NOT delete.
    const result = runOrphanCleanup({
      root,
      knownPaths: new Set(),
      now: () => realMtime + 4 * 60 * 1000,
    });
    expect(result.deleted).toEqual([]);
    expect(existsSync(orphan)).toBe(true);
  });
});
