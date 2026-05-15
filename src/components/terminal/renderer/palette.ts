// ---------------------------------------------------------------------------
// Color resolution for the headless renderer.
//
// xterm-headless cells expose three foreground/background color modes:
//   - default:  use the theme's `foreground` / `background`
//   - palette:  index 0..255 (0..15 are the ANSI 16; 16..255 are the 6×6×6
//               cube + 24-step grayscale ramp standardised by xterm-256color)
//   - RGB:      packed 24-bit value
//
// Inverse video swaps fg/bg AFTER resolution. Bold uses the bright variant
// of palette index < 8 only when the user opts in (boldAsBright). Dim halves
// the foreground alpha.
// ---------------------------------------------------------------------------

import type { IBufferCell } from "@xterm/headless";

export interface RendererPalette {
  /** 16-entry ANSI palette (0..7 normal, 8..15 bright). */
  ansi16: string[];
  fg: string;
  bg: string;
  cursor: string;
  cursorAccent: string;
  selection: string;
  selectionFg?: string;
}

/** Adapt an xterm `ITheme` (from @bonobo/ui) into our renderer palette. */
export function paletteFromXtermTheme(theme: {
  foreground?: string;
  background?: string;
  cursor?: string;
  cursorAccent?: string;
  selection?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
}): RendererPalette {
  const ansi16 = [
    theme.black ?? "#000000",
    theme.red ?? "#cd3131",
    theme.green ?? "#0dbc79",
    theme.yellow ?? "#e5e510",
    theme.blue ?? "#2472c8",
    theme.magenta ?? "#bc3fbc",
    theme.cyan ?? "#11a8cd",
    theme.white ?? "#e5e5e5",
    theme.brightBlack ?? "#666666",
    theme.brightRed ?? "#f14c4c",
    theme.brightGreen ?? "#23d18b",
    theme.brightYellow ?? "#f5f543",
    theme.brightBlue ?? "#3b8eea",
    theme.brightMagenta ?? "#d670d6",
    theme.brightCyan ?? "#29b8db",
    theme.brightWhite ?? "#e5e5e5",
  ];
  return {
    ansi16,
    fg: theme.foreground ?? "#cccccc",
    bg: theme.background ?? "#1e1e1e",
    cursor: theme.cursor ?? theme.foreground ?? "#cccccc",
    cursorAccent: theme.cursorAccent ?? theme.background ?? "#1e1e1e",
    selection: theme.selectionBackground ?? theme.selection ?? "rgba(255,255,255,0.3)",
    selectionFg: theme.selectionForeground,
  };
}

// Pre-compute the standard xterm 256-color palette (indices 16..255):
//   16..231: 6×6×6 cube; index = 16 + 36*r + 6*g + b (each 0..5)
//   232..255: 24-step grayscale ramp at 8..238 step 10.
const ANSI256_FALLBACK: string[] = (() => {
  const arr: string[] = new Array(256);
  // 0..15 are filled at runtime from the active palette (see resolve256).
  for (let i = 0; i < 16; i++) arr[i] = "#000000";
  const cubeSteps = [0, 95, 135, 175, 215, 255];
  for (let i = 16; i < 232; i++) {
    const v = i - 16;
    const r = cubeSteps[Math.floor(v / 36)];
    const g = cubeSteps[Math.floor(v / 6) % 6];
    const b = cubeSteps[v % 6];
    arr[i] = `rgb(${r},${g},${b})`;
  }
  for (let i = 232; i < 256; i++) {
    const v = 8 + (i - 232) * 10;
    arr[i] = `rgb(${v},${v},${v})`;
  }
  return arr;
})();

function rgb(packed: number): string {
  const r = (packed >>> 16) & 0xff;
  const g = (packed >>> 8) & 0xff;
  const b = packed & 0xff;
  return `rgb(${r},${g},${b})`;
}

/** Resolve a palette index (0..255) to a CSS color, preferring the live
 *  ansi16 palette for indices 0..15 so theme switches reflect immediately. */
function resolve256(idx: number, palette: RendererPalette): string {
  if (idx < 16) return palette.ansi16[idx]!;
  return ANSI256_FALLBACK[idx]!;
}

/** Resolve foreground for a cell, applying inverse and dim. */
export function resolveFg(cell: IBufferCell, palette: RendererPalette): string {
  if (cell.isFgDefault()) return palette.fg;
  if (cell.isFgRGB()) return rgb(cell.getFgColor());
  if (cell.isFgPalette()) return resolve256(cell.getFgColor(), palette);
  return palette.fg;
}

/** Resolve background for a cell. */
export function resolveBg(cell: IBufferCell, palette: RendererPalette): string {
  if (cell.isBgDefault()) return palette.bg;
  if (cell.isBgRGB()) return rgb(cell.getBgColor());
  if (cell.isBgPalette()) return resolve256(cell.getBgColor(), palette);
  return palette.bg;
}

export interface ResolvedColors {
  fg: string;
  bg: string;
  bgIsDefault: boolean;
}

/** Resolve fg + bg for a cell with inverse video applied; expose whether
 *  the resulting bg is the default (so the painter can skip the rect fill).
 *  Accepts an optional `out` to reuse across cells in a hot paint loop —
 *  saves ~rows × cols allocations per frame. */
export function resolveColors(
  cell: IBufferCell,
  palette: RendererPalette,
  out?: ResolvedColors,
): ResolvedColors {
  const o = out ?? { fg: "", bg: "", bgIsDefault: true };
  let fg = resolveFg(cell, palette);
  let bg = resolveBg(cell, palette);
  let bgIsDefault = cell.isBgDefault();
  if (cell.isInverse()) {
    const tmp = fg;
    fg = bg;
    bg = tmp;
    bgIsDefault = false;
  }
  o.fg = fg;
  o.bg = bg;
  o.bgIsDefault = bgIsDefault;
  return o;
}
