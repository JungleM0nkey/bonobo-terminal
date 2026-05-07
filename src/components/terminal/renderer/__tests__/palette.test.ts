import { describe, it, expect } from "bun:test";
import {
  paletteFromXtermTheme,
  resolveFg,
  resolveBg,
  resolveColors,
} from "../palette.js";
import type { IBufferCell } from "@xterm/headless";

const TEST_PALETTE = paletteFromXtermTheme({
  foreground: "#ffffff",
  background: "#000000",
  red: "#ff0000",
  green: "#00ff00",
  blue: "#0000ff",
});

/** Build a minimal IBufferCell stub with explicit color flags + values. */
function cell(opts: {
  fgDefault?: boolean;
  fgRGB?: boolean;
  fgPalette?: boolean;
  fgColor?: number;
  bgDefault?: boolean;
  bgRGB?: boolean;
  bgPalette?: boolean;
  bgColor?: number;
  inverse?: boolean;
}): IBufferCell {
  return {
    isFgDefault: () => opts.fgDefault ?? false,
    isFgRGB: () => opts.fgRGB ?? false,
    isFgPalette: () => opts.fgPalette ?? false,
    getFgColor: () => opts.fgColor ?? 0,
    isBgDefault: () => opts.bgDefault ?? false,
    isBgRGB: () => opts.bgRGB ?? false,
    isBgPalette: () => opts.bgPalette ?? false,
    getBgColor: () => opts.bgColor ?? 0,
    isInverse: () => (opts.inverse ?? false ? 1 : 0),
  } as unknown as IBufferCell;
}

describe("paletteFromXtermTheme", () => {
  it("seeds 16 ANSI entries from theme colors", () => {
    expect(TEST_PALETTE.ansi16.length).toBe(16);
    expect(TEST_PALETTE.ansi16[1]).toBe("#ff0000"); // red
    expect(TEST_PALETTE.ansi16[2]).toBe("#00ff00"); // green
    expect(TEST_PALETTE.ansi16[4]).toBe("#0000ff"); // blue
  });

  it("falls back to defaults for missing theme entries", () => {
    const p = paletteFromXtermTheme({});
    expect(p.fg).toBe("#cccccc");
    expect(p.bg).toBe("#1e1e1e");
    expect(p.ansi16[0]).toBe("#000000");
  });

  it("prefers selectionBackground over selection (xterm naming drift)", () => {
    const p = paletteFromXtermTheme({
      selection: "#abcdef",
      selectionBackground: "#fedcba",
    });
    expect(p.selection).toBe("#fedcba");
  });
});

describe("resolveFg / resolveBg — color modes", () => {
  it("default fg uses palette.fg", () => {
    const c = cell({ fgDefault: true, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe(TEST_PALETTE.fg);
  });

  it("palette index 0..15 reads from ansi16", () => {
    const c = cell({ fgPalette: true, fgColor: 1, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe(TEST_PALETTE.ansi16[1]); // red
  });

  it("palette index 16 is from the 6×6×6 cube", () => {
    // index 16 = (0,0,0) cube → rgb(0,0,0)
    const c = cell({ fgPalette: true, fgColor: 16, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe("rgb(0,0,0)");
  });

  it("palette index 231 is the brightest cube cell (255,255,255)", () => {
    const c = cell({ fgPalette: true, fgColor: 231, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe("rgb(255,255,255)");
  });

  it("palette index 232 starts the grayscale ramp at gray-8", () => {
    const c = cell({ fgPalette: true, fgColor: 232, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe("rgb(8,8,8)");
  });

  it("palette index 255 is the brightest gray (238,238,238)", () => {
    const c = cell({ fgPalette: true, fgColor: 255, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe("rgb(238,238,238)");
  });

  it("RGB packed value decodes correctly", () => {
    // 0xff8040 → (255, 128, 64)
    const c = cell({ fgRGB: true, fgColor: 0xff8040, bgDefault: true });
    expect(resolveFg(c, TEST_PALETTE)).toBe("rgb(255,128,64)");
  });
});

describe("resolveColors — inverse + bgIsDefault", () => {
  it("default fg + bg → bgIsDefault is true (painter can skip bg fill)", () => {
    const c = cell({ fgDefault: true, bgDefault: true });
    const { bgIsDefault } = resolveColors(c, TEST_PALETTE);
    expect(bgIsDefault).toBe(true);
  });

  it("non-default bg → bgIsDefault is false", () => {
    const c = cell({ fgDefault: true, bgPalette: true, bgColor: 1 });
    const { bgIsDefault } = resolveColors(c, TEST_PALETTE);
    expect(bgIsDefault).toBe(false);
  });

  it("inverse swaps fg and bg, and disables the bgIsDefault skip-flag", () => {
    const c = cell({ fgDefault: true, bgDefault: true, inverse: true });
    const { fg, bg, bgIsDefault } = resolveColors(c, TEST_PALETTE);
    expect(fg).toBe(TEST_PALETTE.bg);
    expect(bg).toBe(TEST_PALETTE.fg);
    expect(bgIsDefault).toBe(false);
  });

  it("inverse with palette colors swaps them", () => {
    const c = cell({ fgPalette: true, fgColor: 1, bgPalette: true, bgColor: 4, inverse: true });
    const { fg, bg } = resolveColors(c, TEST_PALETTE);
    expect(fg).toBe(TEST_PALETTE.ansi16[4]); // was bg=blue → now fg
    expect(bg).toBe(TEST_PALETTE.ansi16[1]); // was fg=red → now bg
  });
});

describe("resolveBg — same paths as fg", () => {
  it("default bg uses palette.bg", () => {
    const c = cell({ fgDefault: true, bgDefault: true });
    expect(resolveBg(c, TEST_PALETTE)).toBe(TEST_PALETTE.bg);
  });

  it("RGB bg decodes", () => {
    const c = cell({ fgDefault: true, bgRGB: true, bgColor: 0x101010 });
    expect(resolveBg(c, TEST_PALETTE)).toBe("rgb(16,16,16)");
  });
});
