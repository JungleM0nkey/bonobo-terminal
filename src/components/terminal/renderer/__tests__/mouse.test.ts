import { describe, it, expect } from "bun:test";
import {
  encodeMouseEvent,
  buttonFromDom,
  buttonFromWheel,
  modifiersFromDom,
  pixelToCell,
  type MouseContext,
} from "../mouse.js";

const press = (col: number, row: number, button = 0, mod = 0): MouseContext => ({
  col,
  row,
  button,
  modifiers: mod,
  kind: "press",
});

describe("encodeMouseEvent — protocol gating", () => {
  it("returns null when protocol is off", () => {
    expect(encodeMouseEvent(press(0, 0), "off", "any")).toBeNull();
  });

  it("returns null when tracking is none", () => {
    expect(encodeMouseEvent(press(0, 0), "sgr", "none")).toBeNull();
  });

  it("suppresses move events under click-only tracking (DECSET 1000 / vt200)", () => {
    expect(
      encodeMouseEvent({ col: 0, row: 0, button: 3, modifiers: 0, kind: "move" }, "sgr", "click"),
    ).toBeNull();
  });
});

describe("encodeMouseEvent — SGR 1006", () => {
  it("press at (0,0) → CSI <0;1;1M (1-based)", () => {
    expect(encodeMouseEvent(press(0, 0), "sgr", "any")).toBe("\x1b[<0;1;1M");
  });

  it("press at (10, 5) with right button (2) → CSI <2;11;6M", () => {
    expect(encodeMouseEvent(press(10, 5, 2), "sgr", "any")).toBe("\x1b[<2;11;6M");
  });

  it("release uses lowercase 'm'", () => {
    expect(
      encodeMouseEvent({ col: 0, row: 0, button: 0, modifiers: 0, kind: "release" }, "sgr", "any"),
    ).toBe("\x1b[<0;1;1m");
  });

  it("modifiers add into button code (Shift=4, Alt=8, Ctrl=16)", () => {
    expect(encodeMouseEvent(press(0, 0, 0, 4), "sgr", "any")).toBe("\x1b[<4;1;1M");
    expect(encodeMouseEvent(press(0, 0, 0, 16), "sgr", "any")).toBe("\x1b[<16;1;1M");
    expect(encodeMouseEvent(press(0, 0, 0, 4 | 16), "sgr", "any")).toBe("\x1b[<20;1;1M");
  });

  it("move event adds drag bit (+32)", () => {
    expect(
      encodeMouseEvent({ col: 5, row: 5, button: 0, modifiers: 0, kind: "move" }, "sgr", "any"),
    ).toBe("\x1b[<32;6;6M");
  });

  it("encodes wheel-up (64) and wheel-down (65)", () => {
    expect(encodeMouseEvent(press(0, 0, 64), "sgr", "any")).toBe("\x1b[<64;1;1M");
    expect(encodeMouseEvent(press(0, 0, 65), "sgr", "any")).toBe("\x1b[<65;1;1M");
  });

  it("supports very large coordinates (no 223 limit like X10)", () => {
    expect(encodeMouseEvent(press(500, 500), "sgr", "any")).toBe("\x1b[<0;501;501M");
  });
});

describe("encodeMouseEvent — X10 (1000)", () => {
  it("press encodes as CSI M <cb> <cx> <cy> with each byte +32", () => {
    const out = encodeMouseEvent(press(0, 0), "x10", "any");
    expect(out).toBe("\x1b[M" + String.fromCharCode(32) + String.fromCharCode(33) + String.fromCharCode(33));
  });

  it("X10 release uses button 3 (regardless of original)", () => {
    const out = encodeMouseEvent(
      { col: 0, row: 0, button: 0, modifiers: 0, kind: "release" },
      "x10",
      "any",
    );
    // cb = 3 + 32 = 35; col=1+32=33; row=1+32=33
    expect(out).toBe("\x1b[M" + String.fromCharCode(35) + String.fromCharCode(33) + String.fromCharCode(33));
  });

  it("X10 returns null for coords > 223 (cb=col=row offset by +32 hits 7-bit limit)", () => {
    expect(encodeMouseEvent(press(224, 0), "x10", "any")).toBeNull();
    expect(encodeMouseEvent(press(0, 224), "x10", "any")).toBeNull();
  });
});

describe("DOM helpers", () => {
  it("buttonFromDom maps 0→0 (left), 1→1 (middle), 2→2 (right)", () => {
    expect(buttonFromDom(0)).toBe(0);
    expect(buttonFromDom(1)).toBe(1);
    expect(buttonFromDom(2)).toBe(2);
  });

  it("buttonFromDom defaults to 0 for unknown values", () => {
    expect(buttonFromDom(5)).toBe(0);
  });

  it("buttonFromWheel: negative deltaY → 64 (up), positive → 65 (down)", () => {
    expect(buttonFromWheel(-1)).toBe(64);
    expect(buttonFromWheel(1)).toBe(65);
    expect(buttonFromWheel(100)).toBe(65);
  });

  it("modifiersFromDom OR-combines flags", () => {
    expect(modifiersFromDom({ shiftKey: false, altKey: false, ctrlKey: false })).toBe(0);
    expect(modifiersFromDom({ shiftKey: true, altKey: false, ctrlKey: false })).toBe(4);
    expect(modifiersFromDom({ shiftKey: false, altKey: true, ctrlKey: false })).toBe(8);
    expect(modifiersFromDom({ shiftKey: false, altKey: false, ctrlKey: true })).toBe(16);
    expect(modifiersFromDom({ shiftKey: true, altKey: true, ctrlKey: true })).toBe(28);
  });

  it("pixelToCell clamps to grid bounds", () => {
    const rect = { left: 0, top: 0, width: 800, height: 480 };
    // cellWidth=10, cellHeight=20 → click at (105, 45) = col 10, row 2
    expect(pixelToCell({ clientX: 105, clientY: 45 }, rect, 10, 20, 80, 24)).toEqual({ col: 10, row: 2 });
  });

  it("pixelToCell clamps negative coords to 0", () => {
    const rect = { left: 100, top: 100, width: 800, height: 480 };
    expect(pixelToCell({ clientX: 50, clientY: 50 }, rect, 10, 20, 80, 24)).toEqual({ col: 0, row: 0 });
  });

  it("pixelToCell clamps oversize coords to terminal bounds", () => {
    const rect = { left: 0, top: 0, width: 800, height: 480 };
    expect(pixelToCell({ clientX: 9999, clientY: 9999 }, rect, 10, 20, 80, 24)).toEqual({ col: 79, row: 23 });
  });
});
