import type { Subprocess } from "bun";
import { archiveConversation } from "./conversationArchiver.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("pty");

export interface PtySession {
  proc: Subprocess;
  scrollback: string[];
  maxScrollback: number;
  cwd: string;
  createdAt: Date;
  cols: number;
  rows: number;
  onData: Set<(data: string) => void>;
  idleTimer?: ReturnType<typeof setTimeout>;
}

/**
 * PTY Manager — manages terminal sessions.
 *
 * Phase 1: Uses Bun.spawn with piped stdin/stdout (pipe-based).
 * This gives interactive shell access without a real PTY allocation.
 * For Phase 2, node-pty or Bun FFI forkpty() can be swapped in
 * behind this same interface.
 */
class PtyManagerImpl {
  private sessions = new Map<string, PtySession>();

  createSession(
    convId: string,
    opts: { cwd?: string; shell?: string; cols?: number; rows?: number } = {}
  ): PtySession {
    if (this.sessions.has(convId)) {
      this.destroySession(convId);
    }

    const shell = opts.shell ?? process.env.SHELL ?? "/bin/bash";
    const cwd = opts.cwd ?? process.env.HOME ?? "/";
    const cols = opts.cols ?? 80;
    const rows = opts.rows ?? 24;

    // Use `script` to wrap bash in a real PTY so it runs interactively
    // with prompt, readline, and echo — without polluting our process group
    // with job-control signals. `-q` = quiet, `-f` = flush, `-c` = command.
    const proc = Bun.spawn(
      ["script", "-qfc", shell, "/dev/null"],
      {
        cwd,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: process.env.HOME ?? cwd,
          TERM: "xterm-256color",
          SHELL: shell,
          USER: process.env.USER ?? "",
          LANG: process.env.LANG ?? "en_US.UTF-8",
          COLUMNS: String(cols),
          LINES: String(rows),
        },
      },
    );

    const session: PtySession = {
      proc,
      scrollback: [],
      maxScrollback: 10000,
      cwd,
      createdAt: new Date(),
      cols,
      rows,
      onData: new Set(),
    };

    // Read stdout and distribute to listeners + scrollback
    this.pipeOutput(session, convId, proc.stdout).catch(err => log.error(`pipeOutput stdout error: ${err}`));
    if (proc.stderr) {
      this.pipeOutput(session, convId, proc.stderr).catch(err => log.error(`pipeOutput stderr error: ${err}`));
    }

    this.sessions.set(convId, session);

    // 2-hour idle timeout — auto-destroy sessions left idle
    session.idleTimer = setTimeout(() => this.destroySession(convId), 2 * 60 * 60 * 1000);

    return session;
  }

  private async pipeOutput(
    session: PtySession,
    convId: string,
    stream: ReadableStream<Uint8Array> | null
  ): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const text = decoder.decode(value, { stream: true });

        // Add to scrollback
        const lines = text.split("\n");
        for (const line of lines) {
          if (line.length > 0) {
            session.scrollback.push(line);
            if (session.scrollback.length > session.maxScrollback) {
              session.scrollback.shift();
            }
          }
        }

        // Notify listeners
        for (const cb of session.onData) {
          cb(text);
        }
      }
    } catch {
      // Stream closed
    } finally {
      reader.releaseLock();
      this.sessions.delete(convId); // Clean up dead process session
    }
  }

  getSession(convId: string): PtySession | null {
    return this.sessions.get(convId) ?? null;
  }

  /**
   * Write data to the terminal (keystrokes from xterm.js).
   */
  write(convId: string, data: string): void {
    const session = this.sessions.get(convId);
    if (!session?.proc.stdin) return;
    this.resetIdleTimer(convId, session);
    const stdin = session.proc.stdin as { write(data: string): void };
    stdin.write(data);
  }

  /**
   * Push text directly to the terminal display (onData listeners + scrollback)
   * without writing to the PTY stdin. Used to mirror tool output.
   */
  writeOutput(convId: string, text: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;

    // Add to scrollback
    const lines = text.split("\n");
    for (const line of lines) {
      if (line.length > 0) {
        session.scrollback.push(line);
        if (session.scrollback.length > session.maxScrollback) {
          session.scrollback.shift();
        }
      }
    }

    // Notify listeners (pushes to WebSocket → xterm.js)
    for (const cb of session.onData) {
      cb(text);
    }
  }

  /**
   * Get recent scrollback lines.
   */
  getScrollback(convId: string, lines: number = 50): string {
    const session = this.sessions.get(convId);
    if (!session) return "";
    this.resetIdleTimer(convId, session);
    const start = Math.max(0, session.scrollback.length - lines);
    return session.scrollback.slice(start).join("\n");
  }

  /**
   * Resize the terminal.
   * Note: In pipe mode, resize doesn't affect the PTY.
   * With node-pty, this would call term.resize(cols, rows).
   */
  resize(convId: string, cols: number, rows: number): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    session.cols = cols;
    session.rows = rows;
  }

  /**
   * Register a callback for terminal output.
   */
  onData(convId: string, callback: (data: string) => void): () => void {
    const session = this.sessions.get(convId);
    if (!session) return () => {};
    session.onData.add(callback);
    return () => session.onData.delete(callback);
  }

  private resetIdleTimer(convId: string, session: PtySession): void {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
    }
    session.idleTimer = setTimeout(() => this.destroySession(convId), 2 * 60 * 60 * 1000);
  }

  destroySession(convId: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;

    // Clear idle timer
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
    }

    // Fire-and-forget archival before cleanup.
    // archiveConversation handles its own errors internally.
    archiveConversation(convId).catch(() => {});

    try {
      session.proc.kill();
    } catch {
      // Already dead
    }
    session.onData.clear();
    this.sessions.delete(convId);
  }

  destroyAll(): void {
    for (const convId of this.sessions.keys()) {
      this.destroySession(convId);
    }
  }
}

export const ptyManager = new PtyManagerImpl();
