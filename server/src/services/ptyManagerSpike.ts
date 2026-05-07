import { spawn, type IPty, type IDisposable } from "bun-pty";
import { createLogger } from "../utils/logger.js";

const log = createLogger("pty-spike");

export interface PtySpikeSession {
  pty: IPty;
  cwd: string;
  createdAt: Date;
  cols: number;
  rows: number;
  onData: Set<(data: string) => void>;
  dataDisposable: IDisposable;
  exitDisposable: IDisposable;
}

/**
 * Phase 0 spike: bun-pty (real forkpty) drop-in for PtyManager.
 * Throwaway exploratory code — no scrollback, no idle timer, no archival.
 */
class PtyManagerSpikeImpl {
  private sessions = new Map<string, PtySpikeSession>();

  createSession(
    convId: string,
    opts: { cwd?: string; shell?: string; cols?: number; rows?: number } = {},
  ): PtySpikeSession {
    if (this.sessions.has(convId)) {
      this.destroySession(convId);
    }

    const shell = opts.shell ?? process.env.SHELL ?? "/bin/bash";
    const cwd = opts.cwd ?? process.env.HOME ?? "/";
    const cols = opts.cols ?? 80;
    const rows = opts.rows ?? 24;

    // bun-pty's IPtyForkOptions.env requires Record<string,string> — strip
    // undefined values from process.env before passing.
    const cleanEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string") cleanEnv[k] = v;
    }
    cleanEnv.TERM = "xterm-256color";
    cleanEnv.SHELL = shell;
    cleanEnv.COLUMNS = String(cols);
    cleanEnv.LINES = String(rows);

    const pty = spawn(shell, [], {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: cleanEnv,
    });

    const session: PtySpikeSession = {
      pty,
      cwd,
      createdAt: new Date(),
      cols,
      rows,
      onData: new Set(),
      dataDisposable: pty.onData((data) => {
        for (const cb of session.onData) cb(data);
      }),
      exitDisposable: pty.onExit(({ exitCode, signal }) => {
        log.info(`pty ${convId} exited code=${exitCode} signal=${signal ?? "none"}`);
        this.sessions.delete(convId);
      }),
    };

    this.sessions.set(convId, session);
    log.info(`pty ${convId} spawned pid=${pty.pid} ${cols}x${rows}`);
    return session;
  }

  getSession(convId: string): PtySpikeSession | null {
    return this.sessions.get(convId) ?? null;
  }

  write(convId: string, data: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    session.pty.write(data);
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

  destroySession(convId: string): void {
    const session = this.sessions.get(convId);
    if (!session) return;
    try {
      session.dataDisposable.dispose();
    } catch { /* ignore */ }
    try {
      session.exitDisposable.dispose();
    } catch { /* ignore */ }
    try {
      session.pty.kill();
    } catch { /* already dead */ }
    session.onData.clear();
    this.sessions.delete(convId);
  }

  destroyAll(): void {
    for (const convId of [...this.sessions.keys()]) {
      this.destroySession(convId);
    }
  }
}

export const ptyManagerSpike = new PtyManagerSpikeImpl();
