// ---------------------------------------------------------------------------
// Find-in-buffer — replicates xterm SearchAddon's findNext / findPrevious
// API by walking the buffer via IBufferLine.translateToString. The renderer
// highlights the active match by drawing a translucent overlay on the cells
// at the match position.
//
// Used by TerminalSearch (Ctrl+Shift+F overlay from @bonobo/ui).
// ---------------------------------------------------------------------------

import type { Terminal as HeadlessTerminal } from "@xterm/headless";

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}

export interface SearchMatch {
  /** Buffer-absolute Y. */
  bufferY: number;
  startCol: number;
  /** EXCLUSIVE end col. */
  endCol: number;
}

export class TerminalSearch {
  private lastMatch: SearchMatch | null = null;
  /** Activated by attach(); painter pulls this each frame. */
  match: SearchMatch | null = null;

  constructor(private readonly term: HeadlessTerminal) {}

  /** Reset cursor + highlight; call when search box closes. */
  clear(): void {
    this.lastMatch = null;
    this.match = null;
  }

  // ----- xterm SearchAddon API stubs -----
  // The @bonobo/ui TerminalSearch component is typed against `SearchAddon`
  // and calls these methods. Our renderer manages match highlighting via the
  // painter, so the decoration calls are no-ops; we still implement them to
  // satisfy the duck-typed interface and avoid runtime crashes.

  clearDecorations(): void {
    this.match = null;
  }
  clearActiveDecoration(): void {
    this.match = null;
  }
  activate(_terminal: HeadlessTerminal): void {
    /* noop — already wired in constructor */
  }
  dispose(): void {
    this.clear();
  }

  findNext(needle: string, opts: SearchOptions = {}): boolean {
    return this.find(needle, opts, "down");
  }

  findPrevious(needle: string, opts: SearchOptions = {}): boolean {
    return this.find(needle, opts, "up");
  }

  private find(needle: string, opts: SearchOptions, dir: "up" | "down"): boolean {
    if (!needle) {
      this.clear();
      return false;
    }
    const buffer = this.term.buffer.active;
    const total = buffer.length;
    const startY = this.lastMatch
      ? this.lastMatch.bufferY
      : dir === "down"
        ? 0
        : total - 1;
    const startCol = this.lastMatch
      ? dir === "down"
        ? this.lastMatch.endCol
        : this.lastMatch.startCol - 1
      : 0;

    const re = compile(needle, opts);
    const range = dir === "down"
      ? sweep(startY, total, 1, total)
      : sweep(startY, -1, -1, total);

    for (const y of range) {
      const line = buffer.getLine(y);
      if (!line) continue;
      const text = line.translateToString(true);
      const initial = y === startY ? Math.max(0, startCol) : 0;
      const m = matchOnLine(text, re, dir, initial);
      if (m) {
        const found: SearchMatch = { bufferY: y, startCol: m.start, endCol: m.end };
        this.lastMatch = found;
        this.match = found;
        return true;
      }
    }
    if (this.lastMatch) {
      this.lastMatch = null;
      return this.find(needle, opts, dir);
    }
    return false;
  }
}

function compile(needle: string, opts: SearchOptions): RegExp {
  let pattern: string;
  if (opts.regex) pattern = needle;
  else pattern = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (opts.wholeWord) pattern = `\\b${pattern}\\b`;
  return new RegExp(pattern, opts.caseSensitive ? "g" : "gi");
}

function matchOnLine(
  text: string,
  re: RegExp,
  dir: "up" | "down",
  initial: number,
): { start: number; end: number } | null {
  re.lastIndex = 0;
  let last: { start: number; end: number } | null = null;
  let m: RegExpExecArray | null;
  // eslint-disable-next-line no-cond-assign
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (dir === "down" && start >= initial) return { start, end };
    if (dir === "up") {
      if (start < initial) last = { start, end };
      else break;
    }
    if (m[0].length === 0) re.lastIndex++;
  }
  return last;
}

function* sweep(start: number, end: number, step: number, total: number): Generator<number> {
  if (step > 0) {
    for (let y = Math.max(0, start); y < end && y < total; y++) yield y;
  } else {
    for (let y = Math.min(total - 1, start); y > end && y >= 0; y--) yield y;
  }
}
