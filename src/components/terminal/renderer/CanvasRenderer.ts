// ---------------------------------------------------------------------------
// Canvas2D renderer driven by @xterm/headless.
//
// Responsibilities:
//   - Orchestrate per-frame paint of a `<canvas>` from the headless buffer
//   - Maintain a glyph atlas (off-thread rasterization) and dirty-row tracking
//   - Apply theme palette + DPR scaling
//   - Coordinate with selection / search / block overlays for highlight passes
//
// All input handling (keyboard, mouse, paste, scroll) lives in useTerminalHeadless.
// ---------------------------------------------------------------------------

import type { Terminal as HeadlessTerminal } from "@xterm/headless";
import { resolveColors, type RendererPalette, type ResolvedColors } from "./palette.js";
import { GlyphAtlas, styleKey } from "./glyphAtlas.js";
import { selectionRows, type SelectionState } from "./selection.js";
import type { BlockOverlay, BlockMarker } from "./blockOverlay.js";
import { blockGutterColor } from "./blockOverlay.js";
import type { TerminalSearch } from "./search.js";

export interface RendererOptions {
  fontFamily: string;
  fontSize: number;
  /** 1.2 typical. */
  lineHeight: number;
  /** Cursor style preference; honored if the terminal hasn't overridden via DECSCUSR. */
  cursorStyle: "block" | "bar" | "underline";
  cursorBlink: boolean;
}

/** Width of the colored block-gutter bar drawn at the left edge of the canvas. */
export const GUTTER_BAR_PX = 4;
/** Whitespace gap between the gutter bar and the start of the text grid. */
export const GUTTER_GAP_PX = 8;
/** Total reserved zone on the left of the canvas (gutter + gap). All cell
 *  paints translate by this so text never overlaps the gutter. */
export const TEXT_LEFT_PAD_PX = GUTTER_BAR_PX + GUTTER_GAP_PX;

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  /** Glyph cache — tints onto a workspace before blitting to main. */
  private atlas: GlyphAtlas;
  /** Last-applied DPR so atlas cache invalidates when the user moves windows
   *  between displays of different pixel densities. */
  private dpr = 1;
  cellWidth = 0;
  cellHeight = 0;
  /** Per-row dirty flags. Cleared after each paint. */
  private dirtyRows: Uint8Array;
  private allDirty = true;
  /** Viewport-Y the previous frame actually painted at. -1 sentinels "first frame";
   *  used by the scroll-and-blit optimization to compute delta. */
  private prevPaintedViewportY = -1;
  private prevBufferType: "normal" | "alternate" = "normal";
  /** Cached CSS width of the canvas. Avoids a forced layout read inside paint().
   *  Invalidated by resizeCanvas(). */
  private cssWidth = 0;
  /** Scratch for resolveColors(); reused across all cells in a frame so we
   *  don't allocate ~rows × cols ResolvedColors objects per paint. */
  private readonly colorScratch: ResolvedColors = { fg: "", bg: "", bgIsDefault: true };
  private rafId = 0;
  private destroyed = false;
  private blinkOn = true;
  private blinkInterval?: ReturnType<typeof setInterval>;
  private cursorVisible = true;

  /** Optional overlays — render on top of cell text each frame. */
  selection: SelectionState = null;
  blockOverlay?: BlockOverlay;
  search?: TerminalSearch;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly term: HeadlessTerminal,
    private palette: RendererPalette,
    private opts: RendererOptions,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D context unavailable");
    this.ctx = ctx;
    this.dpr = window.devicePixelRatio || 1;
    this.measureFont();
    this.atlas = new GlyphAtlas(this.cellWidth, this.cellHeight, opts.fontFamily, opts.fontSize, this.dpr);
    this.dirtyRows = new Uint8Array(term.rows);

    if (opts.cursorBlink) {
      this.blinkInterval = setInterval(() => {
        this.blinkOn = !this.blinkOn;
        this.markRow(this.term.buffer.active.cursorY);
        this.schedule();
      }, 500);
    }
  }

  /** Measures the cell metrics from the active font. */
  private measureFont(): void {
    this.ctx.font = `${this.opts.fontSize}px ${this.opts.fontFamily}`;
    const m = this.ctx.measureText("M");
    this.cellWidth = Math.max(1, Math.ceil(m.width));
    this.cellHeight = Math.max(1, Math.ceil(this.opts.fontSize * this.opts.lineHeight));
  }

  resizeCanvas(cssWidth: number, cssHeight: number, dpr: number): void {
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.canvas.width = Math.floor(cssWidth * dpr);
    this.canvas.height = Math.floor(cssHeight * dpr);
    this.cssWidth = cssWidth;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.font = `${this.opts.fontSize}px ${this.opts.fontFamily}`;
    this.ctx.textBaseline = "alphabetic";
    // Invalidate the atlas if the device pixel ratio changed (display swap).
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.atlas.reset(this.cellWidth, this.cellHeight, this.opts.fontFamily, this.opts.fontSize, dpr);
    }
    if (this.dirtyRows.length !== this.term.rows) {
      this.dirtyRows = new Uint8Array(this.term.rows);
    }
    this.allDirty = true;
  }

  setPalette(palette: RendererPalette): void {
    this.palette = palette;
    this.allDirty = true;
    this.schedule();
  }

  setOptions(opts: Partial<RendererOptions>): void {
    this.opts = { ...this.opts, ...opts };
    this.measureFont();
    this.atlas.reset(this.cellWidth, this.cellHeight, this.opts.fontFamily, this.opts.fontSize, this.dpr);
    this.allDirty = true;
    this.schedule();
  }

  cellMetrics(): { cellWidth: number; cellHeight: number } {
    return { cellWidth: this.cellWidth, cellHeight: this.cellHeight };
  }

  setCursorVisible(v: boolean): void {
    if (this.cursorVisible === v) return;
    this.cursorVisible = v;
    this.markRow(this.term.buffer.active.cursorY);
    this.schedule();
  }

  /** Mark a single row dirty (viewport-relative). */
  markRow(row: number): void {
    if (row >= 0 && row < this.dirtyRows.length) this.dirtyRows[row] = 1;
  }

  /** Mark everything dirty — for theme changes, scrolls, alt-screen swaps. */
  markAllDirty(): void {
    this.allDirty = true;
  }

  schedule(): void {
    if (this.destroyed || this.rafId) return;
    this.rafId = requestAnimationFrame(() => this.paint());
  }

  dispose(): void {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.blinkInterval) clearInterval(this.blinkInterval);
    // Release the glyph atlas's two backing canvases — ~50KB per terminal
    // instance that otherwise lingers until GC.
    this.atlas.dispose();
  }

  private paint(): void {
    this.rafId = 0;
    if (this.destroyed) return;

    const buffer = this.term.buffer.active;
    const rows = this.term.rows;
    const cols = this.term.cols;
    const viewportY = buffer.viewportY;

    // Resize / alt-screen flip → full repaint, no blit possible.
    if (buffer.type !== this.prevBufferType || this.dirtyRows.length !== rows) {
      this.allDirty = true;
      this.prevBufferType = buffer.type;
      if (this.dirtyRows.length !== rows) this.dirtyRows = new Uint8Array(rows);
    }

    // Scroll-and-blit: when only viewportY changed (no external markAllDirty,
    // no active selection drag) and the shift is smaller than a full screen,
    // copy existing pixels by Δ rows and repaint only the newly-revealed strip.
    // This drops a scroll tick from "rows × cols cell paints" to "one drawImage
    // + |Δ|×cols cell paints" — typically 5–10× cheaper.
    const delta = viewportY - this.prevPaintedViewportY;
    const canBlit =
      !this.allDirty &&
      this.prevPaintedViewportY >= 0 &&
      delta !== 0 &&
      Math.abs(delta) < rows &&
      // Active drag mutates selection.head per mousemove — falling through to
      // the full-grid path keeps coverage diff trivial. A static (post-mouseup)
      // selection composites cleanly through the blit + bounded overlay repaint.
      !(this.selection && this.selection.dragging);

    if (canBlit) {
      // Self-blit: source and destination are the same canvas. The Canvas2D
      // spec mandates an internal copy buffer for this case, so self-overlap
      // is well-defined. The ctx is in CSS pixel space (transform = dpr,...),
      // so dy is in CSS pixels and the source dimensions auto-scale via the
      // transform when drawn back.
      this.ctx.drawImage(this.canvas, 0, -delta * this.cellHeight);
      if (delta > 0) {
        // Scrolled forward — bottom |delta| rows revealed.
        for (let y = rows - delta; y < rows; y++) this.dirtyRows[y] = 1;
      } else {
        // Scrolled back — top |delta| rows revealed.
        for (let y = 0; y < -delta; y++) this.dirtyRows[y] = 1;
      }
      // The cursor is viewport-relative (stays at buffer.cursorY across
      // scrolls), so its pre-blit pixels are now shifted to a wrong row.
      // Mark the cursor row dirty so the row-bg fill erases the ghost before
      // paintCursor draws fresh.
      if (this.cursorVisible) this.dirtyRows[buffer.cursorY] = 1;
    } else if (viewportY !== this.prevPaintedViewportY) {
      // Viewport moved but blit isn't feasible (first frame, active selection,
      // or |Δ| ≥ rows). Fall back to full repaint.
      this.allDirty = true;
    }

    if (this.allDirty) {
      this.dirtyRows.fill(1);
      this.allDirty = false;
    }

    // Use the cached CSS width from resizeCanvas — reading `canvas.clientWidth`
    // here would force a layout flush every frame.
    const cssW = this.cssWidth;

    // Background fill for dirty rows only (or full canvas on first frame).
    // Painted before translate so the bg covers the gutter + gap zone too.
    this.ctx.fillStyle = this.palette.bg;
    for (let y = 0; y < rows; y++) {
      if (!this.dirtyRows[y]) continue;
      this.ctx.fillRect(0, y * this.cellHeight, cssW, this.cellHeight);
    }

    // Shift cell-grid paints right by TEXT_LEFT_PAD_PX so the leftmost
    // column doesn't sit on top of the block gutter. Block-gutter and
    // cursor-blink-zero paints stay in untranslated coords (see below).
    this.ctx.save();
    this.ctx.translate(TEXT_LEFT_PAD_PX, 0);

    const scratch = this.term.buffer.active.getNullCell();

    // Cell paint pass — bg rects + glyphs.
    for (let y = 0; y < rows; y++) {
      if (!this.dirtyRows[y]) continue;
      const line = buffer.getLine(viewportY + y);
      if (!line) continue;
      const lineLen = Math.min(line.length, cols);
      for (let x = 0; x < lineLen; x++) {
        const cell = line.getCell(x, scratch);
        if (!cell) continue;
        const w = cell.getWidth();
        if (w === 0) continue; // continuation of a wide char
        const colors = resolveColors(cell, this.palette, this.colorScratch);
        if (!colors.bgIsDefault) {
          this.ctx.fillStyle = colors.bg;
          this.ctx.fillRect(x * this.cellWidth, y * this.cellHeight, this.cellWidth * w, this.cellHeight);
        }
        const chars = cell.getChars();
        if (chars && chars !== " ") {
          this.drawGlyph(chars, x, y, colors.fg, cell.isBold() !== 0, cell.isItalic() !== 0, w === 2);
        }
        // Underline / strikethrough overlays
        if (cell.isUnderline()) {
          this.ctx.fillStyle = colors.fg;
          this.ctx.fillRect(x * this.cellWidth, (y + 1) * this.cellHeight - 2, this.cellWidth * w, 1);
        }
        if (cell.isStrikethrough()) {
          this.ctx.fillStyle = colors.fg;
          this.ctx.fillRect(
            x * this.cellWidth,
            y * this.cellHeight + Math.floor(this.cellHeight * 0.55),
            this.cellWidth * w,
            1,
          );
        }
      }
    }

    // Selection overlay — bounded to the selected row/col extent so a 3-cell
    // selection doesn't scan all rows × cols.
    if (this.selection) {
      this.ctx.fillStyle = this.palette.selection;
      this.paintSelectionOverlay(buffer, viewportY, rows, cols);
    }

    // Search match overlay (translated coords).
    if (this.search?.match) {
      const m = this.search.match;
      const screenY = m.bufferY - viewportY;
      if (screenY >= 0 && screenY < rows) {
        this.ctx.fillStyle = "rgba(255, 215, 0, 0.4)";
        this.ctx.fillRect(
          m.startCol * this.cellWidth,
          screenY * this.cellHeight,
          (m.endCol - m.startCol) * this.cellWidth,
          this.cellHeight,
        );
      }
    }

    // Cursor (last so it's never occluded; still translated).
    if (this.cursorVisible) this.paintCursor(buffer);

    // Restore to canvas-absolute coords for the block gutter.
    this.ctx.restore();

    // Block gutter (left edge, untranslated; fits inside TEXT_LEFT_PAD_PX).
    if (this.blockOverlay) {
      this.paintBlockGutters(viewportY, rows);
    }

    this.prevPaintedViewportY = viewportY;
    this.dirtyRows.fill(0);
  }

  private drawGlyph(
    ch: string,
    x: number,
    y: number,
    fg: string,
    bold: boolean,
    italic: boolean,
    wide: boolean,
  ): void {
    this.atlas.paint(
      this.ctx,
      ch,
      styleKey(bold, italic),
      fg,
      x * this.cellWidth,
      y * this.cellHeight,
      wide,
    );
  }

  private paintCursor(buffer: HeadlessTerminal["buffer"]["active"]): void {
    if (this.opts.cursorBlink && !this.blinkOn) return;
    const cx = buffer.cursorX;
    const cy = buffer.cursorY;
    this.ctx.save();
    this.ctx.fillStyle = this.palette.cursor;
    switch (this.opts.cursorStyle) {
      case "bar":
        this.ctx.fillRect(cx * this.cellWidth, cy * this.cellHeight, 2, this.cellHeight);
        break;
      case "underline":
        this.ctx.fillRect(cx * this.cellWidth, (cy + 1) * this.cellHeight - 2, this.cellWidth, 2);
        break;
      case "block":
      default:
        this.ctx.globalAlpha = 0.6;
        this.ctx.fillRect(cx * this.cellWidth, cy * this.cellHeight, this.cellWidth, this.cellHeight);
        break;
    }
    this.ctx.restore();
  }

  private paintSelectionOverlay(
    buffer: HeadlessTerminal["buffer"]["active"],
    viewportY: number,
    rows: number,
    cols: number,
  ): void {
    if (!this.selection) return;
    // Compute per-row (startCol, endCol) once, then iterate only those rows
    // and only the selected col range. Avoids the previous rows × cols scan
    // with an isCellSelected hit-test per cell.
    const rowRects = selectionRows(this.selection, cols);
    const scratch = buffer.getNullCell();
    for (const r of rowRects) {
      const screenY = r.bufferY - viewportY;
      if (screenY < 0 || screenY >= rows) continue;
      const line = buffer.getLine(r.bufferY);
      for (let x = r.startCol; x < r.endCol; x++) {
        // Span 2 cells when the cell underneath is wide (CJK / emoji) so the
        // overlay matches the glyph it's tinting. Continuation cells (width 0)
        // are skipped — the wide cell at x-1 already covered them.
        const cell = line ? line.getCell(x, scratch) : null;
        const w = cell ? cell.getWidth() : 1;
        if (w === 0) continue;
        this.ctx.fillRect(
          x * this.cellWidth,
          screenY * this.cellHeight,
          this.cellWidth * (w === 2 ? 2 : 1),
          this.cellHeight,
        );
      }
    }
  }

  private paintBlockGutters(viewportY: number, rows: number): void {
    if (!this.blockOverlay) return;
    const blocks = this.blockOverlay.list();
    for (const b of blocks) {
      // Skip empty no-op shell blocks: these come from the auto-prompt nudge
      // we send after each tool block (writes `\n` into bash, which fires
      // PROMPT_COMMAND with cmd=""). They'd otherwise paint a thin gutter
      // sliver next to every tool block.
      if (b.kind === "shell" && (b.command === undefined || b.command === "")) continue;
      const startY = b.start.line;
      const endY = b.end ? b.end.line : startY;
      // Map to viewport rows, clamping.
      const top = Math.max(0, startY - viewportY);
      const bottom = Math.min(rows - 1, endY - viewportY);
      if (top > rows - 1 || bottom < 0) continue;
      this.ctx.fillStyle = blockGutterColor(b as BlockMarker, this.palette);
      // 2px inset from the canvas edge so the bar doesn't visually merge
      // with the panel border; ends with GUTTER_GAP_PX of breathing room.
      this.ctx.fillRect(2, top * this.cellHeight, GUTTER_BAR_PX, (bottom - top + 1) * this.cellHeight);
    }
  }
}
