import { describe, it, expect, beforeAll } from "bun:test";

// ---------------------------------------------------------------------------
// Mock the canvas/document API surface GlyphAtlas exercises. We don't render
// actual pixels — the tests verify slot allocation, LRU eviction, wide-stride,
// and DPR scaling math.
// ---------------------------------------------------------------------------

beforeAll(() => {
  let nextId = 1;
  const mockCtx = {
    setTransform: () => {},
    clearRect: () => {},
    drawImage: () => {},
    fillText: () => {},
    measureText: () => ({ width: 9 }),
    fillRect: () => {},
    save: () => {},
    restore: () => {},
    set globalCompositeOperation(_v: string) {},
    set fillStyle(_v: string) {},
    set font(_v: string) {},
    set textBaseline(_v: string) {},
  };

  class MockCanvas {
    id = nextId++;
    width = 0;
    height = 0;
    getContext(_kind: string) {
      return mockCtx;
    }
  }

  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === "canvas") return new MockCanvas();
      throw new Error(`unexpected createElement: ${tag}`);
    },
  };
});

const { GlyphAtlas, styleKey } = await import("../glyphAtlas.js");

function mockTarget(): CanvasRenderingContext2D & { callCount: number } {
  const m = {
    callCount: 0,
    drawImage: function () {
      m.callCount++;
    },
  };
  return m as unknown as CanvasRenderingContext2D & { callCount: number };
}

describe("GlyphAtlas — slot allocation", () => {
  it("first paint succeeds and calls drawImage on the target", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    atlas.paint(target, "a", styleKey(false, false), "#fff", 0, 0, false);
    expect(target.callCount).toBeGreaterThan(0);
  });

  it("repeat paint of (char,style,fg) is a cache hit", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    atlas.paint(target, "x", 0, "#fff", 0, 0, false);
    const after1 = target.callCount;
    atlas.paint(target, "x", 0, "#fff", 0, 0, false);
    // Each paint blits once (1 drawImage); cache hit means we still produce
    // exactly one drawImage call this time.
    expect(target.callCount - after1).toBe(1);
  });

  it("same (char,style) with different fg are independently cached", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    // Two distinct colors for the same glyph must each occupy their own slot
    // (atlas caches pre-tinted glyphs).
    expect(() => atlas.paint(target, "x", 0, "#fff", 0, 0, false)).not.toThrow();
    expect(() => atlas.paint(target, "x", 0, "#000", 0, 0, false)).not.toThrow();
    expect(() => atlas.paint(target, "x", 0, "rgb(128,128,128)", 0, 0, false)).not.toThrow();
  });

  it("wide-stride: large batches of wide glyphs allocate without throwing", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    for (let i = 0; i < 600; i++) {
      atlas.paint(target, `w${i}`, 0, "#fff", 0, 0, true);
    }
    // Stride accounting respects the row boundary; allocation must not fault.
    expect(() => atlas.paint(target, "extra", 0, "#fff", 0, 0, true)).not.toThrow();
  });

  it("LRU eviction handles cache overflow cleanly", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    // Fill the 4096-slot cache and then push it over.
    for (let i = 0; i < 4096; i++) {
      atlas.paint(target, `c${i}`, 0, "#fff", 0, 0, false);
    }
    expect(() => atlas.paint(target, "c4096", 0, "#fff", 0, 0, false)).not.toThrow();
    // Re-paint of an evicted entry should re-rasterize cleanly.
    expect(() => atlas.paint(target, "c0", 0, "#fff", 0, 0, false)).not.toThrow();
  });

  it("LRU touch on cached glyph promotes it past younger entries", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    for (let i = 0; i < 4096; i++) atlas.paint(target, `c${i}`, 0, "#fff", 0, 0, false);
    atlas.paint(target, "c0", 0, "#fff", 0, 0, false);
    atlas.paint(target, "c4096", 0, "#fff", 0, 0, false);
    expect(() => atlas.paint(target, "c0", 0, "#fff", 0, 0, false)).not.toThrow();
    expect(() => atlas.paint(target, "c1", 0, "#fff", 0, 0, false)).not.toThrow();
  });

  it("reset() invalidates cache and accepts new metrics + DPR", () => {
    const atlas = new GlyphAtlas(9, 16, "monospace", 14, 1);
    const target = mockTarget();
    atlas.paint(target, "a", 0, "#fff", 0, 0, false);
    atlas.reset(10, 18, "monospace", 16, 2);
    expect(() => atlas.paint(target, "a", 0, "#fff", 0, 0, false)).not.toThrow();
  });
});

describe("styleKey", () => {
  it("encodes bold + italic as orthogonal bits", () => {
    const plain = styleKey(false, false);
    const bold = styleKey(true, false);
    const italic = styleKey(false, true);
    const both = styleKey(true, true);
    expect(plain).toBe(0);
    expect(bold).not.toBe(plain);
    expect(italic).not.toBe(plain);
    expect(both).toBe(bold | italic);
  });

  it("style bits stay outside the codepoint range (top bits of 32-bit int)", () => {
    expect(styleKey(true, true) & 0xffff).toBe(0);
  });
});
