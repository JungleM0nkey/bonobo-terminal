// ---------------------------------------------------------------------------
// OSC 633 — VS Code shell-integration sequences. Used to mark command and
// tool boundaries in the terminal byte stream so the block store can build
// typed `TerminalBlock`s without re-parsing ANSI.
//
// Wire format: `\x1b]633;<code>(;<param>)*\x07`
//   A — prompt start
//   B — prompt end (command start)
//   C — pre-execution
//   D[;<exit>] — command finished (with optional exit code)
//   E;<cmd> — command line
//   P;<key>=<value> — property (e.g. Cwd)
//   T;<kind>;<id>(;<k=v>)* — tool annotation (bonobo-specific extension)
//
// Param values are URL-encoded so semicolons, BEL, and ESC inside cmd/cwd
// strings cannot prematurely terminate the sequence.
// ---------------------------------------------------------------------------

const OSC = "\x1b]633;";
const ST = "\x07"; // BEL — VS Code uses this rather than ESC \

const enc = encodeURIComponent;

export type Osc633Code = "A" | "B" | "C" | "D" | "E" | "P" | "T";

export interface Osc633Frame {
  code: Osc633Code;
  params: string[];
}

/** Ordered event emitted by the streaming parser — text and frames keep their
 *  relative order so callers can interleave block updates with output. */
export type Osc633Event =
  | { type: "text"; text: string }
  | { type: "frame"; frame: Osc633Frame };

export const osc633 = {
  /** Prompt start. */
  A: (): string => `${OSC}A${ST}`,
  /** Prompt end / command start. */
  B: (): string => `${OSC}B${ST}`,
  /** Pre-execution (output bytes follow). */
  C: (): string => `${OSC}C${ST}`,
  /** Command finished, optionally with exit code. */
  D: (exitCode?: number): string =>
    exitCode === undefined ? `${OSC}D${ST}` : `${OSC}D;${exitCode}${ST}`,
  /** Command line (URL-encoded). */
  E: (cmd: string): string => `${OSC}E;${enc(cmd)}${ST}`,
  /** Property — encodes the whole `key=value` string so embedded `=` survives. */
  P: (key: string, value: string): string => `${OSC}P;${enc(`${key}=${value}`)}${ST}`,
  /** Tool annotation — bonobo-specific kind/id/fields. */
  T: (kind: string, id: string, fields?: Record<string, string>): string => {
    const tail = fields
      ? Object.entries(fields)
          .map(([k, v]) => enc(`${k}=${v}`))
          .join(";")
      : "";
    return `${OSC}T;${enc(kind)};${enc(id)}${tail ? ";" + tail : ""}${ST}`;
  },
};

/**
 * Convenience composers for the canonical block patterns. Tools call
 * `ptyManager.writeOutput(convId, osc633Frames.toolStart(...))` to bracket
 * a tool execution with structured frames; the parser turns these into
 * typed `TerminalBlock`s.
 */
export const osc633Frames = {
  /** Open a tool block. Caller writes raw output, then closes with `toolEnd`. */
  toolStart(callId: string, toolName: string, cmd: string): string {
    return osc633.T("tool", callId, { name: toolName, cmd }) + osc633.C();
  },
  /** Close a tool block. */
  toolEnd(exitCode: number, cwd?: string): string {
    return osc633.D(exitCode) + (cwd ? osc633.P("Cwd", cwd) : "");
  },
  /** Mark a tool call as pending user approval. */
  approvalPending(callId: string, toolName: string, cmd: string): string {
    return osc633.T("approval", callId, { name: toolName, cmd, state: "pending" });
  },
  /** Update an existing approval block to granted or denied. */
  approvalUpdate(callId: string, state: "granted" | "denied"): string {
    return osc633.T("approval", callId, { state });
  },
};

/** Random 8-char id for tool-call OSC 633 blocks. */
export function newToolCallId(): string {
  return crypto.randomUUID().slice(0, 8);
}

/** First 3 lines of `script`, with `\n...` ellipsis if longer. */
export function previewScript(script: string): string {
  const lines = script.split("\n");
  const head = lines.slice(0, 3).join("\n");
  return lines.length > 3 ? `${head}\n...` : head;
}

/** Strip ANSI CSI + OSC sequences. Used to clean PTY output before serializing
 *  blocks for the LLM or for `read_terminal`. */
export const ANSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/**
 * Streaming parser for OSC 633 sequences. Tolerates frames split across
 * multiple feed() calls — a partial sequence at the tail is buffered and
 * carried into the next feed.
 */
export class Osc633Parser {
  private buf = "";

  /**
   * Consume a chunk; emit ordered events. Plain text and frames keep their
   * original interleaving so a "C → output → D" sequence in one chunk causes
   * `applyFrame(C) → appendOutput → applyFrame(D)` in the right order.
   */
  feedEvents(chunk: string): Osc633Event[] {
    const buffered = this.buf + chunk;
    this.buf = "";
    const events: Osc633Event[] = [];
    let i = 0;
    let pending = ""; // accumulator for plain text between frames

    const flushText = () => {
      if (pending) {
        events.push({ type: "text", text: pending });
        pending = "";
      }
    };

    while (i < buffered.length) {
      const escIdx = buffered.indexOf("\x1b", i);
      if (escIdx === -1) {
        pending += buffered.slice(i);
        flushText();
        return events;
      }

      pending += buffered.slice(i, escIdx);

      const remaining = buffered.length - escIdx;
      if (remaining < OSC.length) {
        // Could still become an OSC 633 start — hold the tail.
        this.buf = buffered.slice(escIdx);
        flushText();
        return events;
      }

      if (!buffered.startsWith(OSC, escIdx)) {
        // Non-633 ESC sequence — pass the ESC byte through and continue.
        pending += buffered[escIdx];
        i = escIdx + 1;
        continue;
      }

      const stIdx = buffered.indexOf(ST, escIdx + OSC.length);
      if (stIdx === -1) {
        this.buf = buffered.slice(escIdx);
        flushText();
        return events;
      }

      const body = buffered.slice(escIdx + OSC.length, stIdx);
      const frame = parseFrameBody(body);
      flushText();
      if (frame) events.push({ type: "frame", frame });
      i = stIdx + ST.length;
    }

    flushText();
    return events;
  }

  /** Convenience wrapper for callers that don't care about ordering. */
  feed(chunk: string): { frames: Osc633Frame[]; stripped: string } {
    const events = this.feedEvents(chunk);
    const frames: Osc633Frame[] = [];
    let stripped = "";
    for (const e of events) {
      if (e.type === "frame") frames.push(e.frame);
      else stripped += e.text;
    }
    return { frames, stripped };
  }

  reset(): void {
    this.buf = "";
  }
}

function parseFrameBody(body: string): Osc633Frame | null {
  if (body.length === 0) return null;
  const semi = body.indexOf(";");
  const code = (semi === -1 ? body : body.slice(0, semi)) as Osc633Code;
  if (!isValidCode(code)) return null;
  if (semi === -1) return { code, params: [] };
  const raw = body.slice(semi + 1);
  const params = raw.split(";").map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  return { code, params };
}

function isValidCode(s: string): s is Osc633Code {
  return s === "A" || s === "B" || s === "C" || s === "D" || s === "E" || s === "P" || s === "T";
}
