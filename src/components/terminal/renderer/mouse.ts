// ---------------------------------------------------------------------------
// Mouse event → terminal escape sequence (SGR mode 1006 preferred,
// X10/legacy 1000 as fallback). vim/lazygit/htop/fzf set tracking modes
// via DECSET; we emit reports when the mode is active and let the terminal
// pass them to the PTY.
//
// SGR (1006) format:  CSI < <btn> ; <col> ; <row> M (or 'm' for release)
//   col/row are 1-based.
// X10 format:        CSI M Cb Cx Cy   (each byte = value + 32; max 223)
// ---------------------------------------------------------------------------

export type MouseProtocol = "off" | "x10" | "sgr";
export type MouseTracking = "none" | "click" | "drag" | "any";

export interface MouseContext {
  /** Cell column (0-based) under the pointer. */
  col: number;
  /** Cell row (0-based, viewport-relative). */
  row: number;
  /** Pointer button, 0 = left / 1 = middle / 2 = right / 64 = wheel up / 65 = wheel down. */
  button: number;
  /** Modifier mask (Shift=4, Alt=8, Ctrl=16) — added into button code. */
  modifiers: number;
  /** "press" | "move" | "release" */
  kind: "press" | "move" | "release";
}

export function encodeMouseEvent(
  ctx: MouseContext,
  protocol: MouseProtocol,
  tracking: MouseTracking,
): string | null {
  if (protocol === "off" || tracking === "none") return null;
  if (ctx.kind === "move" && tracking === "click") return null;
  if (ctx.kind === "move" && tracking === "drag" && ctx.button === 3) return null;

  // Button code:
  //  0..2 = left/middle/right press
  //  3    = release (X10) — SGR uses the original button + 'm'
  //  32   = drag bit
  //  64+  = scroll wheel
  let cb = ctx.button;
  if (ctx.kind === "move") cb += 32;
  cb += ctx.modifiers;

  const col = Math.max(1, ctx.col + 1);
  const row = Math.max(1, ctx.row + 1);

  if (protocol === "sgr") {
    const action = ctx.kind === "release" ? "m" : "M";
    return `\x1b[<${cb};${col};${row}${action}`;
  }

  // X10 — release reports button 3, no modifier bits.
  if (ctx.kind === "release") cb = 3 + ctx.modifiers;
  if (col > 223 || row > 223) return null; // X10 can't encode beyond 223
  return (
    "\x1b[M" +
    String.fromCharCode(cb + 32) +
    String.fromCharCode(col + 32) +
    String.fromCharCode(row + 32)
  );
}

/** Map a DOM mouse button index (0-2) to terminal button code. */
export function buttonFromDom(domButton: number): number {
  if (domButton === 0) return 0;
  if (domButton === 1) return 1;
  if (domButton === 2) return 2;
  return 0;
}

/** Wheel delta → button code (64 = up, 65 = down). */
export function buttonFromWheel(deltaY: number): number {
  return deltaY < 0 ? 64 : 65;
}

/** Modifiers mask from a DOM event. */
export function modifiersFromDom(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean }): number {
  return (e.shiftKey ? 4 : 0) | (e.altKey ? 8 : 0) | (e.ctrlKey ? 16 : 0);
}

/** Translate a DOM mouse event to cell coords given canvas + cell metrics.
 *
 * `leftPad` is the pixel offset of the cell grid from the canvas's left
 * edge (reserved for the block gutter + gap). Defaults to 0 for callers
 * that paint without a gutter zone.
 */
export function pixelToCell(
  e: { clientX: number; clientY: number },
  canvasRect: DOMRect,
  cellWidth: number,
  cellHeight: number,
  cols: number,
  rows: number,
  leftPad = 0,
): { col: number; row: number } {
  const x = e.clientX - canvasRect.left - leftPad;
  const y = e.clientY - canvasRect.top;
  const col = Math.max(0, Math.min(cols - 1, Math.floor(x / cellWidth)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(y / cellHeight)));
  return { col, row };
}
