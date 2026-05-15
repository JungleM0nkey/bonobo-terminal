import { describe, it, expect, beforeAll } from "bun:test";

// ---------------------------------------------------------------------------
// Regression test for the "terminal doesn't refresh until clicked" bug.
//
// Mocks Canvas2D + rAF + document so CanvasRenderer can run under Bun. Drives
// the renderer through the same event surface useTerminalHeadless wires up
// (onLineFeed → markAllDirty + schedule; onWriteParsed → markRow(prev/cur)).
//
// The bug: a multi-LF chunk (or several chunks within one animation frame)
// causes scroll + content writes; the renderer's scroll-and-blit path
// assumes "content unchanged, only viewport shifted" — which is false when
// content writes happen during the scroll. Without markAllDirty in
// onLineFeed, only the cursor row + revealed-tail rows get repainted, and
// the rows in between keep stale canvas pixels until the user clicks (which
// triggers markAllDirty via onMouseDown's selection-begin path).
// ---------------------------------------------------------------------------

let rafQueue: Array<() => void> = [];
const flushRaf = () => {
  const q = rafQueue;
  rafQueue = [];
  for (const cb of q) cb();
};

beforeAll(() => {
  let nextId = 1;
  const makeMockCtx = () => ({
    setTransform: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    clearRect: () => {},
    drawImage: () => {},
    fillText: () => {},
    measureText: () => ({ width: 9 }),
    fillRect: () => {},
    set globalAlpha(_v: number) {},
    set globalCompositeOperation(_v: string) {},
    set fillStyle(_v: string) {},
    set font(_v: string) {},
    set textBaseline(_v: string) {},
  });

  class MockCanvas {
    id = nextId++;
    width = 0;
    height = 0;
    style: Record<string, string> = {};
    private ctx = makeMockCtx();
    getContext(_kind: string) {
      return this.ctx;
    }
  }

  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === "canvas") return new MockCanvas();
      throw new Error(`unexpected createElement: ${tag}`);
    },
  };
  (globalThis as { window?: unknown }).window = { devicePixelRatio: 1 };
  (globalThis as { devicePixelRatio?: number }).devicePixelRatio = 1;
  (globalThis as { requestAnimationFrame?: (cb: () => void) => number }).requestAnimationFrame =
    (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
  (globalThis as { cancelAnimationFrame?: (id: number) => void }).cancelAnimationFrame = () => {};
});

const { Terminal } = await import("@xterm/headless");
const { CanvasRenderer } = await import("../CanvasRenderer.js");
const { paletteFromXtermTheme } = await import("../palette.js");

const TEST_THEME = {
  foreground: "#fff",
  background: "#000",
  cursor: "#0f0",
  cursorAccent: "#000",
  selection: "rgba(255,255,255,0.3)",
};

/** Build a row-aware mock that records every fillRect(0, y*ch, w, ch) call so
 *  we can assert which rows were repainted in a given frame. */
function instrumentedCanvas(cellH: number) {
  let nextId = 1;
  const filledRows = new Set<number>();
  // Atlas internals call createElement('canvas'); they paint to OFF-SCREEN
  // mocks. We only care about row-bg fillRect calls on the *main* canvas.
  let mainCtx: { fillRect: (x: number, y: number, w: number, h: number) => void } | null = null;

  const makeCtx = (isMain: boolean) => {
    const ctx = {
      setTransform: () => {},
      save: () => {},
      restore: () => {},
      translate: () => {},
      clearRect: () => {},
      drawImage: () => {},
      fillText: () => {},
      measureText: () => ({ width: 9 }),
      fillRect: (_x: number, y: number, _w: number, h: number) => {
        // Renderer's row-bg fill uses h === cellH and x === 0. Glyph + cursor
        // paints use other heights (or non-zero x). Match the row-bg signature.
        if (isMain && _x === 0 && h === cellH) {
          filledRows.add(Math.round(y / cellH));
        }
      },
      set globalAlpha(_v: number) {},
      set globalCompositeOperation(_v: string) {},
      set fillStyle(_v: string) {},
      set font(_v: string) {},
      set textBaseline(_v: string) {},
    };
    if (isMain) mainCtx = ctx;
    return ctx;
  };

  class C {
    id = nextId++;
    width = 0;
    height = 0;
    style: Record<string, string> = {};
    private ctx: ReturnType<typeof makeCtx>;
    constructor(isMain = false) {
      this.ctx = makeCtx(isMain);
    }
    getContext() {
      return this.ctx;
    }
  }

  // First canvas the renderer asks for is the MAIN one (the host canvas the
  // tests construct explicitly — see test body). Off-screen atlas canvases are
  // created via document.createElement after.
  let createdMain = false;
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === "canvas") {
        const isMain = !createdMain;
        createdMain = true;
        return new C(isMain);
      }
      throw new Error(`unexpected createElement: ${tag}`);
    },
  };

  const main = new C(true);
  return { mainCanvas: main as unknown as HTMLCanvasElement, filledRows, resetFrame: () => filledRows.clear(), get mainCtx() { return mainCtx; } };
}

function setupRenderer(rows: number, cols: number) {
  const cellH = 16;
  const inst = instrumentedCanvas(cellH);
  const term = new Terminal({ cols, rows, scrollback: 100, allowProposedApi: true });
  const palette = paletteFromXtermTheme(TEST_THEME);
  const renderer = new CanvasRenderer(inst.mainCanvas, term, palette, {
    fontFamily: "monospace",
    fontSize: 13,
    lineHeight: 1.2,
    cursorStyle: "block",
    cursorBlink: false, // disable blink timer (interferes with frame accounting)
  });
  renderer.resizeCanvas(cols * 9 + 20, rows * cellH, 1);
  return { term, renderer, ...inst };
}

describe("CanvasRenderer — multi-LF refresh (regression for click-to-refresh bug)", () => {
  it("BUG: with markRow-only wiring, mid-rows of a multi-LF chunk stay un-painted", async () => {
    const { term, renderer, filledRows, resetFrame } = setupRenderer(5, 20);

    // First paint to seed prevPaintedViewportY (out of the "first frame" sentinel).
    renderer.schedule();
    flushRaf();
    resetFrame();

    // Reproduce the BUGGY wiring: onLineFeed publishes viewportY only;
    // onWriteParsed marks prev + current cursor row. (Matches code today
    // at useTerminalHeadless.ts:162-191 prior to the fix.)
    let prevCursorY = term.buffer.active.cursorY;
    term.onLineFeed(() => {
      /* publishViewportYIfChanged — no markAllDirty in buggy version */
    });
    term.onWriteParsed(() => {
      const cy = term.buffer.active.cursorY;
      renderer.markRow(prevCursorY);
      renderer.markRow(cy);
      prevCursorY = cy;
      renderer.schedule();
    });
    term.onScroll(() => renderer.schedule());

    // Multi-LF chunk that causes scrolling (5 lines into a 5-row terminal).
    await new Promise<void>((resolve) => term.write("a\nb\nc\nd\ne\n", () => resolve()));
    flushRaf();

    // BUG: only the cursor row + revealed-tail rows are repainted. Rows in
    // between (containing the mid-chunk content) keep stale canvas pixels.
    expect(filledRows.size).toBeLessThan(5);
  });

  it("FIX: when onLineFeed marks all dirty, every row of a multi-LF chunk repaints", async () => {
    const { term, renderer, filledRows, resetFrame } = setupRenderer(5, 20);

    renderer.schedule();
    flushRaf();
    resetFrame();

    // Reproduce the FIXED wiring: onLineFeed calls markAllDirty + schedule.
    let prevCursorY = term.buffer.active.cursorY;
    term.onLineFeed(() => {
      renderer.markAllDirty();
      renderer.schedule();
    });
    term.onWriteParsed(() => {
      const cy = term.buffer.active.cursorY;
      renderer.markRow(prevCursorY);
      renderer.markRow(cy);
      prevCursorY = cy;
      renderer.schedule();
    });
    term.onScroll(() => renderer.schedule());

    await new Promise<void>((resolve) => term.write("a\nb\nc\nd\ne\n", () => resolve()));
    flushRaf();

    // All 5 rows must repaint after a multi-LF chunk.
    expect(filledRows.size).toBe(5);
    expect(filledRows.has(0)).toBe(true);
    expect(filledRows.has(1)).toBe(true);
    expect(filledRows.has(2)).toBe(true);
    expect(filledRows.has(3)).toBe(true);
    expect(filledRows.has(4)).toBe(true);
  });
});
