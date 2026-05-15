// ---------------------------------------------------------------------------
// Glyph atlas — caches PRE-TINTED rasterized glyphs on a 2D grid canvas.
//
// Hot path per cell: a single `ctx.drawImage(atlas, sx,sy,sw,sh, dx,dy,dw,dh)`.
// The fg color is baked into each cached entry at rasterize time, so there's
// no per-cell compositing (no source-in GCO, no save/restore, no workspace
// blit). This was the old pipeline's 5-state-changes-per-glyph cost.
//
// Cache key includes (char, style, fg) so theme palette changes naturally
// orphan the old entries (LRU evicts them as new content comes in).
//
// DPR-aware: backing canvas is sized in physical pixels and the context
// applies `setTransform(dpr,…)` so the public API stays in CSS pixels.
// drawImage source rects are in physical px (drawImage src ignores
// transform); destination rects are in logical (CSS) px on `target`.
//
// Layout: ATLAS_COLS × ATLAS_ROWS grid, MAX_SLOTS single-cell slots total.
// Wide glyphs occupy two adjacent slots in the same row (row-end is skipped
// when only one slot remains). Allocation walks linearly from `nextIdx` and
// evicts any in-the-way occupant — approximates LRU because older entries
// sit at lower indices.
// ---------------------------------------------------------------------------

const STYLE_BOLD = 1 << 21;
const STYLE_ITALIC = 1 << 22;
/** Backing grid: 64 × 64 = 4096 single-cell slots (~10MB at 12×24 CSS, DPR=2). */
const ATLAS_COLS = 64;
const ATLAS_ROWS = 64;
const MAX_SLOTS = ATLAS_COLS * ATLAS_ROWS;

interface Slot {
  /** Linear slot index in the grid (row*ATLAS_COLS + col). */
  idx: number;
  /** True when the glyph spans 2 atlas columns (CJK / emoji). */
  wide: boolean;
}

export function styleKey(bold: boolean, italic: boolean): number {
  return (bold ? STYLE_BOLD : 0) | (italic ? STYLE_ITALIC : 0);
}

export class GlyphAtlas {
  private atlas: HTMLCanvasElement;
  private actx: CanvasRenderingContext2D;
  /** Cache. Insertion order = LRU recency; `delete + set` on touch moves
   *  the entry to the end in O(1). */
  private map = new Map<string, Slot>();
  /** Reverse index: which key owns each slot? Used to detect & resolve
   *  collisions when `nextIdx` wraps past still-occupied entries. */
  private slotKey: (string | null)[];
  /** Next slot to consider for allocation. Walks linearly; wraps to 0. */
  private nextIdx = 0;

  constructor(
    private cellWidth: number,
    private cellHeight: number,
    private fontFamily: string,
    private fontSize: number,
    private dpr: number,
  ) {
    this.atlas = document.createElement("canvas");
    const a = this.atlas.getContext("2d");
    if (!a) throw new Error("atlas 2d ctx unavailable");
    this.actx = a;
    this.slotKey = new Array(MAX_SLOTS).fill(null);
    this.applyMetrics();
  }

  private applyMetrics(): void {
    this.atlas.width = ATLAS_COLS * this.cellWidth * this.dpr;
    this.atlas.height = ATLAS_ROWS * this.cellHeight * this.dpr;
    this.actx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Reset cache + backing canvas. Called on font / DPR change. */
  reset(cellWidth: number, cellHeight: number, fontFamily: string, fontSize: number, dpr: number): void {
    this.cellWidth = cellWidth;
    this.cellHeight = cellHeight;
    this.fontFamily = fontFamily;
    this.fontSize = fontSize;
    this.dpr = dpr;
    this.applyMetrics();
    this.map.clear();
    this.slotKey.fill(null);
    this.nextIdx = 0;
  }

  /** Paint a tinted glyph onto `target` at (dx, dy) in CSS pixels.
   *  Hot path: one Map lookup (cache hit) + one drawImage. */
  paint(
    target: CanvasRenderingContext2D,
    char: string,
    style: number,
    fg: string,
    dx: number,
    dy: number,
    wide: boolean,
  ): void {
    const slot = this.getOrRasterize(char, style, fg, wide);
    const stride = slot.wide ? 2 : 1;
    const cw = stride * this.cellWidth;
    const col = slot.idx % ATLAS_COLS;
    const row = (slot.idx / ATLAS_COLS) | 0;
    target.drawImage(
      this.atlas,
      col * this.cellWidth * this.dpr,   // sx physical
      row * this.cellHeight * this.dpr,  // sy physical
      cw * this.dpr,                     // sw physical
      this.cellHeight * this.dpr,        // sh physical
      dx,                                // dx logical
      dy,                                // dy logical
      cw,                                // dw logical
      this.cellHeight,                   // dh logical
    );
  }

  private getOrRasterize(char: string, style: number, fg: string, wide: boolean): Slot {
    // Composite key. \x01 separators keep parts unambiguous when char itself
    // could be any printable character (including a literal space).
    const key = `${char}\x01${style}\x01${fg}`;
    const cached = this.map.get(key);
    if (cached) {
      // O(1) LRU touch.
      this.map.delete(key);
      this.map.set(key, cached);
      return cached;
    }
    const idx = this.allocSlot(wide ? 2 : 1);
    const slot: Slot = { idx, wide };
    this.slotKey[idx] = key;
    if (wide) this.slotKey[idx + 1] = key;
    this.rasterize(char, style, fg, slot);
    this.map.set(key, slot);
    return slot;
  }

  /** Walk linearly from `nextIdx`, evicting any occupant in our path, until
   *  we find `stride` contiguous same-row slots. Approximates LRU since
   *  older entries cluster at lower indices.
   *
   *  Termination bound: each distinct nextIdx position is visited at most
   *  twice (one eviction iteration + one success iteration), plus up to
   *  ATLAS_ROWS row-end skips for the wide case. 2 × MAX_SLOTS + ATLAS_ROWS
   *  is therefore a strict upper bound. */
  private allocSlot(stride: 1 | 2): number {
    const budget = MAX_SLOTS * 2 + ATLAS_ROWS;
    for (let attempts = 0; attempts < budget; attempts++) {
      // Row-end skip for wide: a wide glyph can't straddle a row boundary
      // because rasterize uses fillText (single contiguous run).
      if (stride === 2 && (this.nextIdx % ATLAS_COLS) + 2 > ATLAS_COLS) {
        const skipKey = this.slotKey[this.nextIdx];
        if (skipKey) this.evictKey(skipKey);
        this.nextIdx = (this.nextIdx + 1) % MAX_SLOTS;
        continue;
      }
      let conflict = false;
      for (let s = 0; s < stride; s++) {
        const occKey = this.slotKey[(this.nextIdx + s) % MAX_SLOTS];
        if (occKey) {
          this.evictKey(occKey);
          conflict = true;
        }
      }
      if (!conflict) {
        const idx = this.nextIdx;
        this.nextIdx = (idx + stride) % MAX_SLOTS;
        return idx;
      }
      // Conflict resolved by eviction; retry at same `nextIdx` (will succeed).
    }
    throw new Error("atlas: slot allocation failed (cache invariant broken)");
  }

  private evictKey(key: string): void {
    const slot = this.map.get(key);
    if (!slot) return;
    this.map.delete(key);
    this.slotKey[slot.idx] = null;
    if (slot.wide) this.slotKey[slot.idx + 1] = null;
  }

  private rasterize(char: string, style: number, fg: string, slot: Slot): void {
    const stride = slot.wide ? 2 : 1;
    const cw = stride * this.cellWidth;
    const col = slot.idx % ATLAS_COLS;
    const row = (slot.idx / ATLAS_COLS) | 0;
    const x = col * this.cellWidth;
    const y = row * this.cellHeight;

    this.actx.clearRect(x, y, cw, this.cellHeight);

    const fontParts: string[] = [];
    if (style & STYLE_ITALIC) fontParts.push("italic");
    if (style & STYLE_BOLD) fontParts.push("bold");
    fontParts.push(`${this.fontSize}px`, this.fontFamily);
    this.actx.font = fontParts.join(" ");
    this.actx.textBaseline = "alphabetic";
    this.actx.fillStyle = fg;
    this.actx.fillText(char, x, y + Math.ceil(this.fontSize * 0.85));
  }

  /** Release the backing canvas. Setting width to 0 frees the underlying
   *  bitmap allocation immediately rather than waiting for GC. */
  dispose(): void {
    this.map.clear();
    this.slotKey.fill(null);
    this.nextIdx = 0;
    this.atlas.width = 0;
    this.atlas.height = 0;
  }
}
