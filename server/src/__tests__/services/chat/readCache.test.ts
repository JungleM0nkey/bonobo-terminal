/**
 * Unit tests for the per-request ReadCache (Phase B1, 2026-05-13).
 *
 * The cache stores receipts for files that have been read in the current
 * request. Subsequent reads of the same path (same mtime) return a receipt
 * instead of executing the read. The cache resets every request because it
 * lives on the request-scoped RoundStateStore.
 */

import { describe, it, expect } from "bun:test";
import { ReadCache } from "../../../services/chat/round/readCache.js";

describe("ReadCache — basic record + hit", () => {
  it("returns null on first lookup", () => {
    const cache = new ReadCache();
    expect(cache.getReceiptIfCached("/x", 1000, 1)).toBeNull();
  });

  it("returns a receipt when path+mtime match a prior record", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 14823, 516, 3);
    const receipt = cache.getReceiptIfCached("/x", 1000, 4);
    expect(receipt).not.toBeNull();
    expect(receipt).toContain("/x");
    expect(receipt).toContain("516 lines");
    expect(receipt).toContain("14823 bytes");
    expect(receipt).toContain("round 3");
  });

  it("returns null when mtime has changed (file modified since)", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 100, 5, 1);
    // After write, mtime would have advanced.
    expect(cache.getReceiptIfCached("/x", 2000, 2)).toBeNull();
  });

  it("evicts the entry on mtime mismatch so subsequent re-record works", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 100, 5, 1);
    // mtime changed -> cache miss, eviction
    expect(cache.getReceiptIfCached("/x", 2000, 2)).toBeNull();
    // Fresh record after the implicit write
    cache.record("/x", 2000, 150, 7, 3);
    const r = cache.getReceiptIfCached("/x", 2000, 4);
    expect(r).toContain("round 3");
    expect(r).toContain("150 bytes");
  });

  it("returns bytes (null receipt) for different paths even when one is cached", () => {
    const cache = new ReadCache();
    cache.record("/a", 1000, 100, 5, 1);
    expect(cache.getReceiptIfCached("/b", 1000, 2)).toBeNull();
  });

  it("preserves first-seen round across multiple receipts", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 100, 5, 3);
    const r1 = cache.getReceiptIfCached("/x", 1000, 4);
    const r2 = cache.getReceiptIfCached("/x", 1000, 5);
    expect(r1).toContain("round 3");
    expect(r2).toContain("round 3");
  });

  it("ignores second record() for an already-cached path", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 100, 5, 3);
    cache.record("/x", 1000, 999, 99, 7); // should be no-op
    const r = cache.getReceiptIfCached("/x", 1000, 8);
    expect(r).toContain("round 3"); // original round preserved
    expect(r).toContain("100 bytes"); // original size preserved
  });
});

describe("ReadCache — line-range receipts (Phase B3)", () => {
  it("includes the requested line range when sed-paging hits cache", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 14823, 516, 3);
    const receipt = cache.getReceiptIfCached("/x", 1000, 5, { start: 10, end: 50 });
    expect(receipt).toContain("lines 10");
    expect(receipt).toContain("50");
  });

  it("falls back to full-file receipt when no line range is given", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 14823, 516, 3);
    const receipt = cache.getReceiptIfCached("/x", 1000, 5);
    expect(receipt).toContain("516 lines");
    expect(receipt).not.toContain("lines 10");
  });
});

describe("ReadCache — invalidation", () => {
  it("invalidate() removes the entry", () => {
    const cache = new ReadCache();
    cache.record("/x", 1000, 100, 5, 1);
    cache.invalidate("/x");
    expect(cache.getReceiptIfCached("/x", 1000, 2)).toBeNull();
  });
});
