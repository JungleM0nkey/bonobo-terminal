// ---------------------------------------------------------------------------
// Block overlay — subscribes to OSC 633 frames (the same protocol the server
// emits for tool/shell blocks) and tracks per-block markers in the buffer.
// The painter renders a 2px gutter line on the rows that belong to each
// block, color-coded by block kind.
//
// We anchor block start/end to xterm-headless `IMarker` objects whose
// `line` property tracks scroll, so block decorations stay correct even
// after scrollback eviction.
// ---------------------------------------------------------------------------

import type { Terminal as HeadlessTerminal, IMarker } from "@xterm/headless";

export type BlockKind = "shell" | "tool" | "approval";

export interface BlockMarker {
  id: string;
  kind: BlockKind;
  start: IMarker;
  /** Set on D frame. While undefined the block is open. */
  end?: IMarker;
  /** Approval only: pending → granted/denied. */
  approvalState?: "pending" | "granted" | "denied";
  exitCode?: number;
  toolName?: string;
  /** Command label captured from the OSC 633 E frame. */
  command?: string;
}

const OSC_CODE = 633;

export class BlockOverlay {
  private blocks: BlockMarker[] = [];
  private current: BlockMarker | null = null;
  private parserDispose?: { dispose(): void };
  /** Set of subscribers notified after every state change. */
  private listeners = new Set<() => void>();
  /** Microtask coalescer — multiple notify() calls in the same OSC chunk
   *  collapse into a single subscriber notification. */
  private notifyScheduled = false;

  constructor(private readonly term: HeadlessTerminal, private readonly maxBlocks = 200) {}

  /** Subscribe to block list changes. Returns an unsubscribe fn. */
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    queueMicrotask(() => {
      this.notifyScheduled = false;
      for (const cb of this.listeners) cb();
    });
  }

  /** Find the block whose row range contains the given buffer-absolute Y, or
   *  for closed blocks the row exactly matching its start. Used by hover. */
  findAtBufferY(bufferY: number): BlockMarker | null {
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i]!;
      const top = b.start.line;
      const bottom = b.end ? b.end.line : top;
      if (bufferY >= top && bufferY <= bottom) return b;
    }
    return null;
  }

  findById(id: string): BlockMarker | null {
    for (const b of this.blocks) if (b.id === id) return b;
    return null;
  }

  /** Closest closed block with `start.line < bufferY`. Used for Ctrl+↑.
   *  Open blocks are skipped so jump-nav doesn't get stuck on the running
   *  command. */
  prevBefore(bufferY: number): BlockMarker | null {
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i]!;
      if (!b.end) continue;
      if (b.start.line < bufferY) return b;
    }
    return null;
  }

  /** Closest closed block with `start.line > bufferY`. Used for Ctrl+↓. */
  nextAfter(bufferY: number): BlockMarker | null {
    for (const b of this.blocks) {
      if (!b.end) continue;
      if (b.start.line > bufferY) return b;
    }
    return null;
  }

  attach(): void {
    this.parserDispose = this.term.parser.registerOscHandler(OSC_CODE, (data) => {
      this.handle(data);
      return true;
    });
  }

  dispose(): void {
    this.parserDispose?.dispose();
    // IMarker.dispose() throws if the underlying terminal was already
    // disposed (e.g. teardown order swap during HMR / StrictMode unmount).
    // Each marker is independent — a single bad one shouldn't prevent us
    // from cleaning up the rest.
    for (const b of this.blocks) {
      try { b.start.dispose(); } catch { /* ignore */ }
      try { b.end?.dispose(); } catch { /* ignore */ }
    }
    this.blocks.length = 0;
    this.current = null;
    this.listeners.clear();
  }

  /** All blocks in chronological order. */
  list(): readonly BlockMarker[] {
    return this.blocks;
  }

  private handle(data: string): void {
    const semi = data.indexOf(";");
    const code = semi === -1 ? data : data.slice(0, semi);
    const params = semi === -1 ? [] : data.slice(semi + 1).split(";").map(decodeOrSelf);

    switch (code) {
      case "A": {
        if (this.current && !this.current.end) this.closeOpen(undefined);
        const m = this.term.registerMarker(0);
        if (!m) return;
        this.current = { id: `s${this.blocks.length}`, kind: "shell", start: m };
        this.blocks.push(this.current);
        this.evictIfFull();
        this.notify();
        return;
      }
      case "B":
      case "C":
        return;
      case "D": {
        const exit = params[0] !== undefined && params[0] !== "" ? Number(params[0]) : undefined;
        this.closeOpen(Number.isFinite(exit) ? exit : undefined);
        this.notify();
        return;
      }
      case "E": {
        // Command-line label. Only set on shell blocks — a stale shell-
        // integration E frame must NOT overwrite the command field of an
        // active tool block (race when shell prompt arrives mid-tool).
        if (this.current?.kind === "shell" && params[0]) {
          this.current.command = params[0];
          this.notify();
        }
        return;
      }
      case "P":
      case "T": {
        const fields = parseFields(params);
        if (code === "T") {
          const kindRaw = params[0];
          const id = params[1] ?? `t${this.blocks.length}`;
          const kind: BlockKind =
            kindRaw === "approval" ? "approval" : kindRaw === "tool" ? "tool" : "shell";
          if (kind === "approval") {
            const existing = this.blocks.find((b) => b.kind === "approval" && b.id === id);
            const state = (fields.state ?? "pending") as BlockMarker["approvalState"];
            if (existing) {
              existing.approvalState = state;
              this.notify();
            } else {
              const m = this.term.registerMarker(0);
              if (!m) return;
              this.blocks.push({
                id,
                kind: "approval",
                start: m,
                approvalState: state,
                toolName: fields.name,
                command: fields.cmd,
              });
              this.evictIfFull();
              this.notify();
            }
            return;
          }
          if (this.current && !this.current.end) this.closeOpen(undefined);
          const m = this.term.registerMarker(0);
          if (!m) return;
          this.current = {
            id,
            kind: "tool",
            start: m,
            toolName: fields.name,
            command: fields.cmd,
          };
          this.blocks.push(this.current);
          this.evictIfFull();
          this.notify();
        }
        return;
      }
    }
  }

  private closeOpen(exitCode: number | undefined): void {
    if (!this.current || this.current.end) {
      this.current = null;
      return;
    }
    const m = this.term.registerMarker(0);
    if (m) this.current.end = m;
    this.current.exitCode = exitCode;
    this.current = null;
  }

  private evictIfFull(): void {
    while (this.blocks.length > this.maxBlocks) {
      const dropped = this.blocks.shift()!;
      try { dropped.start.dispose(); } catch { /* ignore */ }
      try { dropped.end?.dispose(); } catch { /* ignore */ }
    }
  }
}

function decodeOrSelf(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Parse `key=value` fields from a T frame's tail (params[2..]).
 *  T frames are `T;<kind>;<id>(;<key=value>)*` — the kind+id are at indices
 *  0 and 1; everything after is a key=value pair. */
function parseFields(params: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 2; i < params.length; i++) {
    const p = params[i]!;
    const eq = p.indexOf("=");
    if (eq !== -1) out[p.slice(0, eq)] = p.slice(eq + 1);
  }
  return out;
}

/** Map a block kind to a gutter accent color (CSS). Painter passes palette
 *  for theme-aware tints. */
export function blockGutterColor(
  block: BlockMarker,
  palette: { ansi16: string[]; fg: string },
): string {
  if (block.kind === "approval") {
    if (block.approvalState === "denied") return palette.ansi16[1]!; // red
    if (block.approvalState === "granted") return palette.ansi16[2]!; // green
    return palette.ansi16[3]!; // yellow (pending)
  }
  if (block.kind === "tool") {
    if (block.exitCode !== undefined && block.exitCode !== 0) return palette.ansi16[1]!; // red
    return palette.ansi16[4]!; // blue
  }
  // shell
  if (block.exitCode !== undefined && block.exitCode !== 0) return palette.ansi16[1]!;
  return palette.ansi16[8]!; // bright black (subdued)
}
