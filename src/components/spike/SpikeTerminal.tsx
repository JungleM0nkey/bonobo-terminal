import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/headless";
import type { IBufferCell } from "@xterm/headless";
import { TerminalSpikeWS } from "../../services/terminalSpikeService";

const FONT_FAMILY = "'JetBrains Mono', Menlo, Consolas, monospace";
const FONT_SIZE = 14;
const LINE_HEIGHT_RATIO = 1.2;

const BG = "#1a1b26";
const FG = "#c0caf5";
const CURSOR = "#7aa2f7";

// Tokyo Night-ish 16-color ANSI palette (normal + bright)
const ANSI16 = [
  "#15161e", "#f7768e", "#9ece6a", "#e0af68",
  "#7aa2f7", "#bb9af7", "#7dcfff", "#a9b1d6",
  "#414868", "#f7768e", "#9ece6a", "#e0af68",
  "#7aa2f7", "#bb9af7", "#7dcfff", "#c0caf5",
];

function rgbHex(color: number): string {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return `rgb(${r},${g},${b})`;
}

function resolveFg(cell: IBufferCell): string {
  if (cell.isFgDefault()) return FG;
  if (cell.isFgRGB()) return rgbHex(cell.getFgColor());
  if (cell.isFgPalette()) {
    const idx = cell.getFgColor();
    if (idx < 16) return ANSI16[idx];
    return FG; // 256-color fallback for spike
  }
  return FG;
}

function resolveBg(cell: IBufferCell): string {
  if (cell.isBgDefault()) return BG;
  if (cell.isBgRGB()) return rgbHex(cell.getBgColor());
  if (cell.isBgPalette()) {
    const idx = cell.getBgColor();
    if (idx < 16) return ANSI16[idx];
    return BG;
  }
  return BG;
}

export function SpikeTerminal() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // --- font metrics ---
    ctx.font = `${FONT_SIZE}px ${FONT_FAMILY}`;
    ctx.textBaseline = "alphabetic";
    const metrics = ctx.measureText("M");
    const cellWidth = Math.ceil(metrics.width);
    const cellHeight = Math.ceil(FONT_SIZE * LINE_HEIGHT_RATIO);
    const baselineOffset = Math.ceil(FONT_SIZE * 0.85); // hand-tuned

    // --- terminal + ws ---
    const term = new Terminal({
      cols: 80,
      rows: 24,
      allowProposedApi: true,
      scrollback: 1000,
    });

    const ws = new TerminalSpikeWS();
    const convId = (typeof crypto !== "undefined" && "randomUUID" in crypto)
      ? crypto.randomUUID()
      : `spike-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    ws.onData((data) => term.write(data));
    const dataDisposable = term.onData((d) => ws.send(d));
    ws.connect(convId);

    // --- paint loop ---
    let dirty = true;
    let rafId = 0;
    let dpr = window.devicePixelRatio || 1;

    function applyCanvasSize() {
      if (!canvas || !ctx || !container) return;
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(rect.width, cellWidth * 2);
      const cssH = Math.max(rect.height, cellHeight * 2);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = `${FONT_SIZE}px ${FONT_FAMILY}`;
      ctx.textBaseline = "alphabetic";
    }

    function paint() {
      rafId = 0;
      if (!dirty || !canvas || !ctx) return;
      dirty = false;

      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;

      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, cssW, cssH);

      const buffer = term.buffer.active;
      const rows = term.rows;
      const cols = term.cols;
      const viewportY = buffer.viewportY;

      const scratchCell = buffer.getNullCell();

      for (let y = 0; y < rows; y++) {
        const line = buffer.getLine(viewportY + y);
        if (!line) continue;
        const lineLen = Math.min(line.length, cols);

        // Background pass
        for (let x = 0; x < lineLen; x++) {
          const cell = line.getCell(x, scratchCell);
          if (!cell) continue;
          let bg = resolveBg(cell);
          let fg = resolveFg(cell);
          if (cell.isInverse()) {
            const tmp = bg; bg = fg; fg = tmp;
          }
          if (bg !== BG) {
            ctx.fillStyle = bg;
            ctx.fillRect(x * cellWidth, y * cellHeight, cellWidth, cellHeight);
          }
        }

        // Glyph pass
        for (let x = 0; x < lineLen; x++) {
          const cell = line.getCell(x, scratchCell);
          if (!cell) continue;
          const chars = cell.getChars();
          if (!chars || chars === " ") continue;
          let fg = resolveFg(cell);
          let bg = resolveBg(cell);
          if (cell.isInverse()) {
            const tmp = bg; bg = fg; fg = tmp;
          }
          ctx.fillStyle = fg;
          if (cell.isBold()) {
            ctx.font = `bold ${FONT_SIZE}px ${FONT_FAMILY}`;
          } else {
            ctx.font = `${FONT_SIZE}px ${FONT_FAMILY}`;
          }
          ctx.fillText(chars, x * cellWidth, y * cellHeight + baselineOffset);
        }
      }

      // Cursor
      const cx = buffer.cursorX;
      const cy = buffer.cursorY;
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = CURSOR;
      ctx.fillRect(cx * cellWidth, cy * cellHeight, cellWidth, cellHeight);
      ctx.globalAlpha = 1;
    }

    function schedule() {
      dirty = true;
      if (!rafId) rafId = requestAnimationFrame(paint);
    }

    const offWriteParsed = term.onWriteParsed(schedule);
    const offCursorMove = term.onCursorMove(schedule);
    const offScroll = term.onScroll(schedule);
    const offResize = term.onResize(schedule);

    // --- initial size + observer ---
    applyCanvasSize();
    const initialCols = Math.max(2, Math.floor(canvas.clientWidth / cellWidth));
    const initialRows = Math.max(2, Math.floor(canvas.clientHeight / cellHeight));
    term.resize(initialCols, initialRows);
    ws.resize(initialCols, initialRows);
    schedule();

    const ro = new ResizeObserver(() => {
      dpr = window.devicePixelRatio || 1;
      applyCanvasSize();
      const cols = Math.max(2, Math.floor(canvas.clientWidth / cellWidth));
      const rows = Math.max(2, Math.floor(canvas.clientHeight / cellHeight));
      term.resize(cols, rows);
      ws.resize(cols, rows);
      schedule();
    });
    ro.observe(container);

    // --- keyboard ---
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey) return; // let browser handle cmd shortcuts
      if (e.ctrlKey && !e.altKey && e.key.length === 1) {
        const code = e.key.toLowerCase().charCodeAt(0);
        if (code >= 97 && code <= 122) {
          e.preventDefault();
          term.input(String.fromCharCode(code - 96));
          return;
        }
      }
      const map: Record<string, string> = {
        Enter: "\r",
        Backspace: "\x7f",
        Tab: "\t",
        Escape: "\x1b",
        ArrowUp: "\x1b[A",
        ArrowDown: "\x1b[B",
        ArrowRight: "\x1b[C",
        ArrowLeft: "\x1b[D",
        Home: "\x1b[H",
        End: "\x1b[F",
        Delete: "\x1b[3~",
        PageUp: "\x1b[5~",
        PageDown: "\x1b[6~",
      };
      if (map[e.key]) {
        e.preventDefault();
        term.input(map[e.key]);
        return;
      }
      if (e.key.length === 1 && !e.altKey) {
        e.preventDefault();
        term.input(e.key);
      }
    }

    canvas.addEventListener("keydown", onKeyDown);
    canvas.focus();

    // --- cleanup ---
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("keydown", onKeyDown);
      offWriteParsed.dispose();
      offCursorMove.dispose();
      offScroll.dispose();
      offResize.dispose();
      dataDisposable.dispose();
      ws.disconnect();
      try { term.dispose(); } catch { /* noop */ }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        background: BG,
        overflow: "hidden",
      }}
    >
      <canvas
        ref={canvasRef}
        tabIndex={0}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          outline: "none",
        }}
      />
    </div>
  );
}
