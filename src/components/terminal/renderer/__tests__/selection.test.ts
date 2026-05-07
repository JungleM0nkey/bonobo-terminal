import { describe, it, expect } from "bun:test";
import {
  selectionRows,
  isCellSelected,
  extractSelectionText,
  type Selection,
} from "../selection.js";

const sel = (anchorCol: number, anchorY: number, headCol: number, headY: number): Selection => ({
  anchor: { col: anchorCol, bufferY: anchorY },
  head: { col: headCol, bufferY: headY },
  dragging: false,
});

describe("selectionRows — normalization", () => {
  it("returns one row for single-line selection in reading order", () => {
    const rows = selectionRows(sel(2, 5, 10, 5), 80);
    expect(rows).toEqual([{ bufferY: 5, startCol: 2, endCol: 10 }]);
  });

  it("normalizes a backward-drag (head before anchor on same row)", () => {
    const rows = selectionRows(sel(10, 5, 2, 5), 80);
    expect(rows).toEqual([{ bufferY: 5, startCol: 2, endCol: 10 }]);
  });

  it("normalizes anchor-below-head across rows", () => {
    const rows = selectionRows(sel(70, 7, 10, 5), 80);
    expect(rows).toEqual([
      { bufferY: 5, startCol: 10, endCol: 80 },
      { bufferY: 6, startCol: 0, endCol: 80 },
      { bufferY: 7, startCol: 0, endCol: 70 },
    ]);
  });

  it("emits one full-row entry per intervening line in a multi-line selection", () => {
    const rows = selectionRows(sel(5, 3, 7, 6), 80);
    expect(rows.length).toBe(4);
    expect(rows[0]).toEqual({ bufferY: 3, startCol: 5, endCol: 80 });
    expect(rows[1]).toEqual({ bufferY: 4, startCol: 0, endCol: 80 });
    expect(rows[2]).toEqual({ bufferY: 5, startCol: 0, endCol: 80 });
    expect(rows[3]).toEqual({ bufferY: 6, startCol: 0, endCol: 7 });
  });

  it("skips rows where end <= start (zero-width sliver at boundary)", () => {
    const rows = selectionRows(sel(10, 5, 10, 5), 80);
    expect(rows).toEqual([]);
  });
});

describe("isCellSelected", () => {
  it("returns false for null selection", () => {
    expect(isCellSelected(null, 0, 0)).toBe(false);
  });

  it("includes start col, excludes end col (half-open range)", () => {
    const s = sel(2, 5, 10, 5);
    expect(isCellSelected(s, 2, 5)).toBe(true);
    expect(isCellSelected(s, 9, 5)).toBe(true);
    expect(isCellSelected(s, 10, 5)).toBe(false);
    expect(isCellSelected(s, 1, 5)).toBe(false);
  });

  it("returns false for rows outside the selection range", () => {
    const s = sel(2, 5, 10, 5);
    expect(isCellSelected(s, 5, 4)).toBe(false);
    expect(isCellSelected(s, 5, 6)).toBe(false);
  });

  it("multi-line selection: full row in the middle is fully selected", () => {
    const s = sel(2, 3, 5, 7);
    expect(isCellSelected(s, 0, 5)).toBe(true);
    expect(isCellSelected(s, 79, 5)).toBe(true);
  });
});

describe("extractSelectionText", () => {
  it("calls getLineText for each selected row and joins with \\n", () => {
    const calls: Array<[number, number, number]> = [];
    const getLineText = (y: number, s: number, e: number) => {
      calls.push([y, s, e]);
      return `line${y}-${s}-${e}    `; // trailing whitespace to verify trim
    };
    const text = extractSelectionText(sel(2, 5, 8, 7), 80, getLineText);
    expect(calls).toEqual([
      [5, 2, 80],
      [6, 0, 80],
      [7, 0, 8],
    ]);
    // Trailing whitespace gets stripped per row.
    expect(text).toBe("line5-2-80\nline6-0-80\nline7-0-8");
  });

  it("returns empty string for a zero-width selection", () => {
    const text = extractSelectionText(sel(5, 3, 5, 3), 80, () => "should not be called");
    expect(text).toBe("");
  });
});
