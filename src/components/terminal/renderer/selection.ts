// ---------------------------------------------------------------------------
// Selection state machine — anchor + head cell coords, plus a helper that
// returns the rectangles the painter should overlay each frame.
//
// Selections are stored in BUFFER coords (absolute Y, including scrollback)
// so they survive scroll. The painter converts to viewport coords at draw.
// ---------------------------------------------------------------------------

export interface CellPoint {
  col: number;
  /** Absolute buffer Y (baseY + viewport row). */
  bufferY: number;
}

export interface Selection {
  anchor: CellPoint;
  head: CellPoint;
  /** True while mouse is held; false after mouseup (selection persists). */
  dragging: boolean;
}

export type SelectionState = Selection | null;

export interface SelectionRow {
  bufferY: number;
  /** start col, inclusive. */
  startCol: number;
  /** end col, EXCLUSIVE. */
  endCol: number;
}

/** Normalize so `start` is always before/equal to `end` in reading order. */
function normalize(s: Selection): { start: CellPoint; end: CellPoint } {
  const { anchor, head } = s;
  if (anchor.bufferY < head.bufferY || (anchor.bufferY === head.bufferY && anchor.col <= head.col)) {
    return { start: anchor, end: head };
  }
  return { start: head, end: anchor };
}

/** Produce per-row rect data for painting the selection overlay. */
export function selectionRows(s: Selection, cols: number): SelectionRow[] {
  const { start, end } = normalize(s);
  const rows: SelectionRow[] = [];
  for (let y = start.bufferY; y <= end.bufferY; y++) {
    const startCol = y === start.bufferY ? start.col : 0;
    const endCol = y === end.bufferY ? end.col : cols;
    if (endCol > startCol) {
      rows.push({ bufferY: y, startCol, endCol });
    }
  }
  return rows;
}

/** Hit-test a buffer cell for selection overlay. */
export function isCellSelected(s: Selection | null, col: number, bufferY: number): boolean {
  if (!s) return false;
  const { start, end } = normalize(s);
  if (bufferY < start.bufferY || bufferY > end.bufferY) return false;
  if (bufferY === start.bufferY && col < start.col) return false;
  if (bufferY === end.bufferY && col >= end.col) return false;
  return true;
}

/** Extract selected text from a buffer using the rows and a line-string fn. */
export function extractSelectionText(
  s: Selection,
  cols: number,
  getLineText: (bufferY: number, startCol: number, endCol: number) => string,
): string {
  const rows = selectionRows(s, cols);
  return rows
    .map((r) => getLineText(r.bufferY, r.startCol, r.endCol).replace(/\s+$/, ""))
    .join("\n");
}
