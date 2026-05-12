import { spawn, type IPty, type IDisposable } from "bun-pty";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { archiveConversation } from "./conversationArchiver.js";
import { createLogger } from "../utils/logger.js";
import { Osc633Parser, type Osc633Frame } from "../utils/osc633.js";
import { LIMITS } from "../config/limits.js";

const log = createLogger("pty");

/**
 * Reserved session key for the standalone "no conversation" terminal — the
 * panel uses this when `activeConversationId` is null so users can type
 * commands without first starting a chat. Conversation-lifecycle hooks
 * (archival, etc.) are skipped for this key. Must match the frontend
 * constant in `src/services/terminalService.ts`.
 */
export const GLOBAL_SESSION_KEY = "__global__";

const isGlobalSession = (convId: string): boolean => convId === GLOBAL_SESSION_KEY;

// ---------------------------------------------------------------------------
// Block model
// ---------------------------------------------------------------------------

export type BlockKind = "shell" | "tool" | "approval";

export interface TerminalBlock {
  /** Stable id. For tool blocks this is the tool callId; for shell blocks a
   *  monotonic per-session counter. For approval markers, the originating
   *  tool callId so subsequent T;state= updates can find them. */
  id: string;
  kind: BlockKind;
  /** Tool name when kind === "tool"; "approval" carries it via toolName too. */
  toolName?: string;
  /** Command line. Populated from OSC 633 E (or from inline shell prompt). */
  command?: string;
  /** Working directory at execution time (from OSC 633 P;Cwd=…). */
  cwd?: string;
  /** Raw output bytes between C/B and D. ANSI-included. */
  output: string;
  /** Exit code from OSC 633 D;<code>. Undefined while open or for D without code. */
  exitCode?: number;
  /** Approval state for kind === "approval". */
  approvalState?: "pending" | "denied" | "granted";
  /** ms epoch — set on the opening frame (A/T/E). */
  startedAt: number;
  /** ms epoch — set on D. Open blocks have undefined. */
  endedAt?: number;
}

export interface GetBlocksQuery {
  /** Default 20, max MAX_BLOCKS_PER_QUERY. */
  limit?: number;
  /** Filter to kind. */
  kind?: BlockKind | BlockKind[];
  /** Filter by ms-epoch lower bound. */
  since?: number;
  /** Filter by tool name. */
  toolName?: string;
}

const MAX_BLOCKS = 200;
const MAX_BLOCKS_PER_QUERY = 100;
const MAX_BLOCK_OUTPUT_BYTES = 16 * 1024; // 16 KB cap per block to bound memory

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export interface PtySession {
  pty: IPty;
  scrollback: string[];
  maxScrollback: number;
  blocks: TerminalBlock[];
  /** The block currently accumulating output, if any. */
  currentBlock: TerminalBlock | null;
  /** Counter for shell-block ids (per session). */
  shellBlockCounter: number;
  /** Streaming OSC 633 parser. State persists across PTY chunks. */
  parser: Osc633Parser;
  cwd: string;
  shell: string;
  createdAt: Date;
  cols: number;
  rows: number;
  onData: Set<(data: string) => void>;
  dataDisposable: IDisposable;
  exitDisposable: IDisposable;
  idleTimer?: ReturnType<typeof setTimeout>;
}

// ---------------------------------------------------------------------------
// Shell integration env
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
const SHELL_INT_DIR = resolve(HERE, "../../data/shellIntegration");

function detectShellName(shellPath: string): "bash" | "zsh" | "other" {
  const base = shellPath.split("/").pop() ?? "";
  if (base === "bash") return "bash";
  if (base === "zsh") return "zsh";
  return "other";
}

interface ShellIntegrationSpec {
  /** Extra args to pass to the shell on spawn (e.g. `--rcfile <path>`). */
  args: string[];
  /** Env mutations to merge into the spawned process. */
  env: Record<string, string>;
}

/**
 * Build the shell-integration spawn config for the given shell.
 *
 * Interactive bash ignores `BASH_ENV`, so we pass `--rcfile` to point at our
 * integration script. The script itself sources `~/.bashrc` first to preserve
 * user customisations.
 *
 * Zsh respects `ZDOTDIR`; we point it at our integration dir whose `.zshrc`
 * sources the user's real `~/.zshrc` (path stashed in `BONOBO_USER_ZDOTDIR`)
 * before loading our hooks.
 */
function buildShellIntegration(shell: string): ShellIntegrationSpec {
  // Override Starship's config path so the wrapped terminal shows a prompt
  // styled to match the app chrome (cyan/violet on slate). The user's
  // ~/.config/starship.toml is ignored here intentionally — its theme
  // (often gruvbox-flavored) tends to fight our UI. Harmless if Starship
  // isn't installed: shells fall back to their default PS1.
  const STARSHIP_CONFIG = resolve(SHELL_INT_DIR, "starship-bonobo.toml");

  const which = detectShellName(shell);
  if (which === "bash") {
    return {
      args: ["--rcfile", resolve(SHELL_INT_DIR, "shell-integration.bash"), "-i"],
      env: { BONOBO_SHELL_INTEGRATION: "1", STARSHIP_CONFIG },
    };
  }
  if (which === "zsh") {
    return {
      args: [],
      env: {
        ZDOTDIR: SHELL_INT_DIR,
        BONOBO_SHELL_INTEGRATION: "1",
        BONOBO_USER_ZDOTDIR: process.env.ZDOTDIR ?? process.env.HOME ?? "",
        STARSHIP_CONFIG,
      },
    };
  }
  return { args: [], env: { STARSHIP_CONFIG } };
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

class PtyManagerImpl {
  private sessions = new Map<string, PtySession>();
  /** Injectable clock — overridden by tests to make `since`/`startedAt`
   *  filters deterministic without real waiting. Defaults to `Date.now`. */
  private nowFn: () => number = Date.now;

  /** @internal — test-only clock injection. */
  _setNowForTest(fn: () => number): void {
    this.nowFn = fn;
  }

  createSession(
    convId: string,
    opts: { cwd?: string; shell?: string; cols?: number; rows?: number } = {},
  ): PtySession {
    if (this.sessions.has(convId)) {
      this.destroySession(convId);
    }

    const shell = opts.shell ?? process.env.SHELL ?? "/bin/bash";
    const cwd = opts.cwd ?? process.env.HOME ?? "/";
    const cols = opts.cols ?? 80;
    const rows = opts.rows ?? 24;

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string") env[k] = v;
    }
    env.TERM = env.TERM ?? "xterm-256color";
    const integration = buildShellIntegration(shell);
    Object.assign(env, integration.env);

    const pty = spawn(shell, integration.args, {
      name: env.TERM,
      cols,
      rows,
      cwd,
      env,
    });

    const session: PtySession = {
      pty,
      scrollback: [],
      maxScrollback: 10000,
      blocks: [],
      currentBlock: null,
      shellBlockCounter: 0,
      parser: new Osc633Parser(),
      cwd,
      shell,
      createdAt: new Date(),
      cols,
      rows,
      onData: new Set(),
      dataDisposable: { dispose() {} } as IDisposable,
      exitDisposable: { dispose() {} } as IDisposable,
    };

    session.dataDisposable = pty.onData((chunk: string) => this.handleChunk(session, chunk));
    session.exitDisposable = pty.onExit(() => {
      // Natural exit: cancel the idle timer (resource leak otherwise) and
      // archive — destroySession won't be called on this path.
      if (session.idleTimer) clearTimeout(session.idleTimer);
      if (!isGlobalSession(convId)) archiveConversation(convId).catch(() => {});
      this.sessions.delete(convId);
    });

    this.sessions.set(convId, session);
    // Idle reaper: default 30min, configurable via limits.json / BONOBO_PTY_IDLE_MS.
    // Scrollback persists to disk so a stale conversation re-hydrates on reconnect.
    session.idleTimer = setTimeout(() => this.destroySession(convId), LIMITS.ptyIdleTimeoutMs);

    return session;
  }

  // -------------------------------------------------------------------------
  // Chunk pipeline: parse OSC 633, update blocks, fan out stripped text.
  // -------------------------------------------------------------------------

  /**
   * Handle a chunk of bytes from any source — the PTY itself or an injected
   * tool-mirror via writeOutput. Both go through the same parser so OSC 633
   * frames in synthetic tool output update the block ring identically.
   */
  private handleChunk(session: PtySession, chunk: string): void {
    // Order matters: a chunk like `<C>output<D>` must apply C first, then
    // attribute the output to the still-open block, then D finalizes it.
    const events = session.parser.feedEvents(chunk);
    for (const ev of events) {
      if (ev.type === "frame") {
        this.applyFrame(session, ev.frame);
      } else if (ev.text) {
        if (session.currentBlock) {
          const remaining = MAX_BLOCK_OUTPUT_BYTES - session.currentBlock.output.length;
          if (remaining > 0) {
            session.currentBlock.output += ev.text.slice(0, remaining);
          }
        }
        this.appendScrollback(session, ev.text);
      }
    }

    // Listeners receive the FULL chunk (OSC 633 included) — xterm.js ignores
    // unknown OSC sequences harmlessly, and a future custom renderer can use
    // them to drive block decorations.
    if (chunk) {
      for (const cb of session.onData) cb(chunk);
    }
  }

  private appendScrollback(session: PtySession, text: string): void {
    const lines = text.split("\n");
    for (const line of lines) {
      if (line.length > 0) {
        session.scrollback.push(line);
        if (session.scrollback.length > session.maxScrollback) {
          session.scrollback.shift();
        }
      }
    }
  }

  private applyFrame(session: PtySession, frame: Osc633Frame): void {
    const now = this.nowFn();

    switch (frame.code) {
      case "A": {
        // Prompt start. If an open SHELL block is still uncommitted, close
        // it as "no-exit". Tool blocks are owned by their tool handler — a
        // shell prompt appearing mid-tool (e.g. async race between toolStart
        // and toolEnd) must NOT prematurely finalize them; we drop the A.
        if (session.currentBlock) {
          if (session.currentBlock.kind === "tool") return;
          this.finalizeBlock(session, undefined);
        }
        const block: TerminalBlock = {
          id: `s${session.shellBlockCounter++}`,
          kind: "shell",
          output: "",
          startedAt: now,
        };
        session.currentBlock = block;
        return;
      }
      case "B":
        // Prompt end / command start. Currently a no-op — E carries the cmd.
        return;
      case "C":
        // Pre-execution. No state change — output bytes follow.
        return;
      case "D": {
        const exitParam = frame.params[0];
        const exit = exitParam !== undefined && exitParam !== "" ? Number(exitParam) : undefined;
        this.finalizeBlock(session, Number.isFinite(exit) ? exit : undefined);
        return;
      }
      case "E": {
        const cmd = frame.params[0] ?? "";
        if (!session.currentBlock) {
          session.currentBlock = {
            id: `s${session.shellBlockCounter++}`,
            kind: "shell",
            output: "",
            startedAt: now,
          };
        }
        session.currentBlock.command = cmd;
        return;
      }
      case "P": {
        const kv = frame.params[0] ?? "";
        const eq = kv.indexOf("=");
        if (eq === -1) return;
        const key = kv.slice(0, eq);
        const value = kv.slice(eq + 1);
        if (session.currentBlock && key === "Cwd") {
          session.currentBlock.cwd = value;
        }
        return;
      }
      case "T": {
        // T;<kind>;<id>(;<key=value>)*
        const [kindRaw, id, ...kv] = frame.params;
        const kind = (kindRaw === "tool" || kindRaw === "approval" ? kindRaw : "tool") as BlockKind;
        const fields: Record<string, string> = {};
        for (const entry of kv) {
          const eq = entry.indexOf("=");
          if (eq !== -1) fields[entry.slice(0, eq)] = entry.slice(eq + 1);
        }

        if (kind === "approval") {
          // Approval markers don't displace the currentBlock — they're
          // appended directly to the ring as transient state for the UI.
          // Subsequent T;approval;<id>;state=… mutates the existing one.
          const existing = session.blocks.find((b) => b.kind === "approval" && b.id === id);
          const state = (fields.state ?? "pending") as TerminalBlock["approvalState"];
          if (existing) {
            existing.approvalState = state;
            existing.endedAt = state === "pending" ? undefined : now;
          } else {
            const block: TerminalBlock = {
              id: id ?? `a${session.shellBlockCounter++}`,
              kind: "approval",
              toolName: fields.name,
              command: fields.cmd,
              output: "",
              approvalState: state,
              startedAt: now,
              endedAt: state === "pending" ? undefined : now,
            };
            session.blocks.push(block);
            this.evictIfFull(session);
          }
          return;
        }

        // Tool block — replace currentBlock (closing any previous) so output
        // bytes land here.
        if (session.currentBlock) this.finalizeBlock(session, undefined);
        const block: TerminalBlock = {
          id: id ?? `t${session.shellBlockCounter++}`,
          kind: "tool",
          toolName: fields.name,
          command: fields.cmd,
          output: "",
          startedAt: now,
        };
        session.currentBlock = block;
        return;
      }
    }
  }

  private finalizeBlock(session: PtySession, exit: number | undefined): void {
    const block = session.currentBlock;
    if (!block) return;
    block.exitCode = exit;
    block.endedAt = this.nowFn();
    session.blocks.push(block);
    this.evictIfFull(session);
    session.currentBlock = null;
    // Tools mirror their output without involving bash, so bash never re-
    // emits PS1 + OSC A — the user is left without an input line. Poke
    // stdin with `\n` so bash runs an empty command, fires PROMPT_COMMAND,
    // and renders a fresh prompt. Shell blocks are bash itself prompting,
    // so they don't need (and would loop on) this nudge.
    if (block.kind === "tool") {
      session.pty.write("\n");
    }
  }

  private evictIfFull(session: PtySession): void {
    while (session.blocks.length > MAX_BLOCKS) session.blocks.shift();
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  getSession(convId: string): PtySession | null {
    return this.sessions.get(convId) ?? null;
  }

  /** Forward keystrokes to the PTY. */
  write(convId: string, data: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    this.resetIdleTimer(convId, session);
    session.pty.write(data);
  }

  /**
   * Push synthetic text into the terminal display (without writing to PTY
   * stdin). Used by tools to mirror their output and emit OSC 633 frames.
   * The bytes flow through the same parser as PTY output.
   *
   * Real PTY data arrives with CRLF (kernel ONLCR). Tool-mirror bytes are
   * pipe-captured stdout, so they have lone `\n` — without this normalization
   * the headless xterm parser reads `\n` as LF-only and every line stair-
   * steps from the previous line's last column. OSC 633 frames are
   * URL-encoded so they never contain raw `\n`; safe to normalize blindly.
   */
  writeOutput(convId: string, text: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    const normalized = text.replace(/(?<!\r)\n/g, "\r\n");
    this.handleChunk(session, normalized);
  }

  /** Legacy: raw scrollback as `\n`-joined string. Still used by SSH context. */
  getScrollback(convId: string, lines = 50): string {
    const session = this.sessions.get(convId);
    if (!session) return "";
    this.resetIdleTimer(convId, session);
    const start = Math.max(0, session.scrollback.length - lines);
    return session.scrollback.slice(start).join("\n");
  }

  /** Structured block query — preferred over getScrollback for new code. */
  getBlocks(convId: string, query: GetBlocksQuery = {}): TerminalBlock[] {
    const session = this.sessions.get(convId);
    if (!session) return [];
    const limit = Math.min(query.limit ?? 20, MAX_BLOCKS_PER_QUERY);
    const kinds = query.kind === undefined
      ? null
      : Array.isArray(query.kind)
        ? new Set(query.kind)
        : new Set([query.kind]);
    const filtered: TerminalBlock[] = [];
    for (let i = session.blocks.length - 1; i >= 0 && filtered.length < limit; i--) {
      const b = session.blocks[i];
      if (kinds && !kinds.has(b.kind)) continue;
      if (query.since !== undefined && b.startedAt < query.since) continue;
      if (query.toolName !== undefined && b.toolName !== query.toolName) continue;
      filtered.push(b);
    }
    return filtered.reverse();
  }

  resize(convId: string, cols: number, rows: number): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    session.cols = cols;
    session.rows = rows;
    try {
      session.pty.resize(cols, rows);
    } catch (err) {
      log.warn(`pty ${convId} resize failed: ${String(err)}`);
    }
  }

  onData(convId: string, callback: (data: string) => void): () => void {
    const session = this.sessions.get(convId);
    if (!session) return () => {};
    session.onData.add(callback);
    return () => session.onData.delete(callback);
  }

  private resetIdleTimer(convId: string, session: PtySession): void {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => this.destroySession(convId), 2 * 60 * 60 * 1000);
  }

  destroySession(convId: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;

    if (session.idleTimer) clearTimeout(session.idleTimer);

    if (!isGlobalSession(convId)) archiveConversation(convId).catch(() => {});

    try {
      session.dataDisposable.dispose();
      session.exitDisposable.dispose();
    } catch { /* ignore */ }

    try {
      session.pty.kill();
    } catch { /* already dead */ }

    session.onData.clear();
    this.sessions.delete(convId);
  }

  destroyAll(): void {
    for (const convId of Array.from(this.sessions.keys())) {
      this.destroySession(convId);
    }
  }

  // -------------------------------------------------------------------------
  // Test-only entry points. Bypass real bun-pty so we can exercise the
  // chunk pipeline / block state machine without spawning a shell.
  // -------------------------------------------------------------------------

  /** @internal */
  _injectChunkForTest(convId: string, chunk: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    this.handleChunk(session, chunk);
  }

  /** @internal — Read writes captured by the stub PTY in tests. */
  _getStubWritesForTest(convId: string): string[] {
    const session = this.sessions.get(convId);
    if (!session) return [];
    const stub = session.pty as unknown as { __writes?: string[] };
    return stub.__writes ?? [];
  }

  /** @internal */
  _createSessionForTest(convId: string): PtySession {
    if (this.sessions.has(convId)) this.destroySession(convId);
    const session: PtySession = {
      pty: makeStubPty(),
      scrollback: [],
      maxScrollback: 10000,
      blocks: [],
      currentBlock: null,
      shellBlockCounter: 0,
      parser: new Osc633Parser(),
      cwd: "/tmp",
      shell: "/bin/bash",
      createdAt: new Date(),
      cols: 80,
      rows: 24,
      onData: new Set(),
      dataDisposable: { dispose() {} } as IDisposable,
      exitDisposable: { dispose() {} } as IDisposable,
    };
    this.sessions.set(convId, session);
    return session;
  }
}

// Stub IPty for tests — never reached at runtime in production.
// Captures `write` calls so tests can assert prompt-redraw side effects.
interface StubPty extends IPty {
  __writes: string[];
}
function makeStubPty(): StubPty {
  const noop = { dispose() {} } as IDisposable;
  const writes: string[] = [];
  return {
    pid: -1,
    cols: 80,
    rows: 24,
    process: "stub",
    onData: () => noop,
    onExit: () => noop,
    write: (data: string) => {
      writes.push(data);
    },
    resize: () => {},
    kill: () => {},
    __writes: writes,
  } as unknown as StubPty;
}

export const ptyManager = new PtyManagerImpl();
