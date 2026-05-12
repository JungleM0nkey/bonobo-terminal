// ---------------------------------------------------------------------------
// Glyph atlas — caches rasterized glyphs as white-on-transparent shapes in a
// strip canvas, then tints them at draw time on a small workspace canvas to
// avoid the source-in-on-bg bug that bit the previous attempt.
//
// Pipeline per cell:
//   1. atlas → workspace canvas at slot (workspace was just cleared)
//   2. workspace globalCompositeOperation = source-in + fillRect(fg) → tinted glyph
//   3. drawImage(workspace, ...) onto main canvas
//
// DPR-aware: backing canvases are sized in physical pixels and both contexts
// apply `setTransform(dpr,…)` so the public API stays in CSS pixels. drawImage
// between canvases uses physical-px source rects and logical dest rects, which
// preserves a 1:1 texture mapping at the destination's physical resolution —
// crisp text on retina displays.
//
// The cached glyphs are color-agnostic so the LRU cap is small (~1024) and
// hit rate is high. A typical paint costs `clearRect + drawImage + fillRect +
// drawImage`, vs xterm.js's WebGL approach (one GPU blit). Far cheaper than
// fillText for repeated chars.
// ---------------------------------------------------------------------------

const STYLE_BOLD = 1 << 21;
const STYLE_ITALIC = 1 << 22;
const MAX_SLOTS = 1024;

interface Slot {
  /** X position in the atlas strip (cells, not pixels). */
  index: number;
  /** True if the glyph is wide (occupies 2 cells). */
  wide: boolean;
}

export function styleKey(bold: boolean, italic: boolean): number {
  return (bold ? STYLE_BOLD : 0) | (italic ? STYLE_ITALIC : 0);
}

export class GlyphAtlas {
  private atlas: HTMLCanvasElement;
  private actx: CanvasRenderingContext2D;
  private workspace: HTMLCanvasElement;
  private wctx: CanvasRenderingContext2D;
  /** Cache. Map iteration is insertion-ordered — `delete + set` on touch
   *  moves a key to the end in O(1), and `keys().next()` yields the oldest. */
  private map = new Map<string, Slot>();
  private nextSlotIndex = 0;

  constructor(
    private cellWidth: number,
    private cellHeight: number,
    private fontFamily: string,
    private fontSize: number,
    private dpr: number,
  ) {
    this.atlas = document.createElement("canvas");
    this.workspace = document.createElement("canvas");
    const a = this.atlas.getContext("2d");
    const w = this.workspace.getContext("2d");
    if (!a) throw new Error("atlas 2d ctx unavailable");
    if (!w) throw new Error("workspace 2d ctx unavailable");
    this.actx = a;
    this.wctx = w;
    this.applyMetrics();
  }

  /** Resize backing canvases and re-apply the DPR transform. */
  private applyMetrics(): void {
    this.atlas.width = this.cellWidth * MAX_SLOTS * this.dpr;
    this.atlas.height = this.cellHeight * this.dpr;
    this.workspace.width = this.cellWidth * 2 * this.dpr;
    this.workspace.height = this.cellHeight * this.dpr;
    this.actx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.wctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Reset the cache when font metrics, size, or DPR change. */
  reset(cellWidth: number, cellHeight: number, fontFamily: string, fontSize: number, dpr: number): void {
    this.cellWidth = cellWidth;
    this.cellHeight = cellHeight;
    this.fontFamily = fontFamily;
    this.fontSize = fontSize;
    this.dpr = dpr;
    this.applyMetrics();
    this.map.clear();
    this.nextSlotIndex = 0;
  }

  /** Paint a tinted glyph onto `target` at (dx, dy) in CSS pixels. */
  paint(
    target: CanvasRenderingContext2D,
    char: string,
    style: number,
    fg: string,
    dx: number,
    dy: number,
    wide: boolean,
  ): void {
    const slot = this.getOrRasterize(char, style, wide);
    const cw = wide ? this.cellWidth * 2 : this.cellWidth;

    // Source rect is in atlas PHYSICAL pixels (drawImage src ignores transform);
    // dest rect is in workspace LOGICAL pixels (the transform scales to physical).
    this.wctx.clearRect(0, 0, cw, this.cellHeight);
    this.wctx.drawImage(
      this.atlas,
      slot.index * this.cellWidth * this.dpr, // sx physical
      0,                                       // sy physical
      cw * this.dpr,                           // sw physical
      this.cellHeight * this.dpr,              // sh physical
      0,                                       // dx logical
      0,                                       // dy logical
      cw,                                      // dw logical
      this.cellHeight,                         // dh logical
    );
    this.wctx.save();
    this.wctx.globalCompositeOperation = "source-in";
    this.wctx.fillStyle = fg;
    this.wctx.fillRect(0, 0, cw, this.cellHeight);
    this.wctx.restore();

    // Workspace → main: src physical, dst logical (main's transform scales).
    target.drawImage(
      this.workspace,
      0,                            // sx physical (workspace top-left)
      0,                            // sy physical
      cw * this.dpr,                // sw physical
      this.cellHeight * this.dpr,   // sh physical
      dx,                           // dx logical
      dy,                           // dy logical
      cw,                           // dw logical
      this.cellHeight,              // dh logical
    );
  }

  private getOrRasterize(char: string, style: number, wide: boolean): Slot {
    const key = `${char} ${style}`;
    const cached = this.map.get(key);
    if (cached) {
      // O(1) LRU touch: deleting + re-inserting moves the entry to the end
      // of the Map's insertion-ordered iteration, so `evictOldest` (which
      // pulls from the front via `keys().next()`) discards the truly-oldest.
      this.map.delete(key);
      this.map.set(key, cached);
      return cached;
    }

    const stride = wide ? 2 : 1;
    while (this.nextSlotIndex + stride > MAX_SLOTS) this.evictOldest();
    const slot: Slot = { index: this.nextSlotIndex, wide };
    this.nextSlotIndex += stride; // wide glyphs occupy 2 atlas columns
    this.rasterize(char, style, slot);
    this.map.set(key, slot);
    return slot;
  }

  private rasterize(char: string, style: number, slot: Slot): void {
    const cw = slot.wide ? this.cellWidth * 2 : this.cellWidth;
    const x = slot.index * this.cellWidth;

    this.actx.clearRect(x, 0, cw, this.cellHeight);

    const fontParts: string[] = [];
    if (style & STYLE_ITALIC) fontParts.push("italic");
    if (style & STYLE_BOLD) fontParts.push("bold");
    fontParts.push(`${this.fontSize}px`, this.fontFamily);
    this.actx.font = fontParts.join(" ");
    this.actx.textBaseline = "alphabetic";
    this.actx.fillStyle = "#fff";
    this.actx.fillText(char, x, Math.ceil(this.fontSize * 0.85));
  }

  private evictOldest(): void {
    const iter = this.map.keys().next();
    if (iter.done) return;
    const oldest = iter.value;
    const slot = this.map.get(oldest)!;
    this.map.delete(oldest);
    // Reuse the freed slot index for the next rasterization. Eviction always
    // frees the oldest (lowest-index) slot first under normal flow.
    this.nextSlotIndex = Math.min(this.nextSlotIndex, slot.index);
  }

  /** Release the backing canvases. Setting width to 0 frees the underlying
   *  bitmap allocation immediately rather than waiting for GC — important
   *  because two canvases at terminal-strip dimensions (≈ cellWidth × 1024
   *  cells × DPR) hold ~50KB of texture memory per terminal instance. */
  dispose(): void {
    this.map.clear();
    this.nextSlotIndex = 0;
    this.atlas.width = 0;
    this.atlas.height = 0;
    this.workspace.width = 0;
    this.workspace.height = 0;
  }
}
