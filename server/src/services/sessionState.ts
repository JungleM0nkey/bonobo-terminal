interface SessionState {
  cwd: string;
  filesModified: string[];
  recentActions: string[];
  currentTask: string | null;
  errorsEncountered: string[];
  /** The user's latest message — used by intent-driven filtering in web tools. */
  currentQuery: string | null;
}

/**
 * Lightweight session state tracker.
 * Updated after each tool call to provide "what was I working on?" context.
 * Serializes to ~100-200 tokens for injection into the system prompt.
 */
export class SessionStateTracker {
  private state: SessionState;

  constructor(cwd: string) {
    this.state = {
      cwd,
      filesModified: [],
      recentActions: [],
      currentTask: null,
      errorsEncountered: [],
      currentQuery: null,
    };
  }

  get cwd(): string {
    return this.state.cwd;
  }

  setCwd(cwd: string): void {
    this.state.cwd = cwd;
  }

  setTask(task: string): void {
    this.state.currentTask = task;
  }

  hasTask(): boolean {
    return this.state.currentTask !== null;
  }

  setQuery(query: string): void {
    this.state.currentQuery = query;
  }

  getQuery(): string | null {
    return this.state.currentQuery;
  }

  /**
   * Called after each tool execution.
   */
  recordAction(
    toolName: string,
    args: Record<string, unknown>,
    result: string,
    exitCode?: number
  ): void {
    const summary = `${toolName}(${this.summarizeArgs(args)})`;
    this.state.recentActions.push(summary);
    if (this.state.recentActions.length > 5) {
      this.state.recentActions.shift();
    }

    if (toolName === "write_file" && args.path) {
      this.addFile(String(args.path));
    }

    if (exitCode !== undefined && exitCode !== 0) {
      const errorLine =
        result.split("\n").find((l) => /error|fail|exception/i.test(l)) ??
        result.slice(0, 100);
      this.state.errorsEncountered.push(errorLine);
      if (this.state.errorsEncountered.length > 3) {
        this.state.errorsEncountered.shift();
      }
    }
  }

  /**
   * Serialize to a compact string for system prompt injection.
   * ~100-200 tokens.
   */
  serialize(): string {
    const parts: string[] = [];

    if (this.state.filesModified.length) {
      parts.push(
        `Files modified: ${this.state.filesModified.slice(-10).join(", ")}`
      );
    }
    if (this.state.recentActions.length) {
      parts.push(
        `Recent actions: ${this.state.recentActions.join(" -> ")}`
      );
    }
    if (this.state.currentTask) {
      parts.push(`Current task: ${this.state.currentTask}`);
    }
    if (this.state.errorsEncountered.length) {
      parts.push(
        `Recent errors: ${this.state.errorsEncountered.join("; ")}`
      );
    }

    return parts.length ? parts.join("\n") : "";
  }

  private addFile(path: string): void {
    this.state.filesModified = this.state.filesModified.filter(
      (f) => f !== path
    );
    this.state.filesModified.push(path);
    if (this.state.filesModified.length > 10) {
      this.state.filesModified.shift();
    }
  }

  private summarizeArgs(args: Record<string, unknown>): string {
    return Object.entries(args)
      .map(([k, v]) => {
        const s = String(v);
        return s.length > 40 ? `${k}="${s.slice(0, 37)}..."` : `${k}="${s}"`;
      })
      .join(", ");
  }
}

// Per-conversation session state
const sessions = new Map<string, SessionStateTracker>();

export function getSessionState(
  conversationId: string,
  cwd?: string
): SessionStateTracker {
  let session = sessions.get(conversationId);
  if (!session) {
    session = new SessionStateTracker(cwd ?? process.env.HOME ?? "/");
    sessions.set(conversationId, session);
  }
  return session;
}

export function destroySessionState(conversationId: string): void {
  sessions.delete(conversationId);
}

// ---------------------------------------------------------------------------
// Last tool selection (global, for Toolbox UI)
// ---------------------------------------------------------------------------

export interface LastToolSelection {
  triggersFired: string[];
  toolCount: number;
  toolCap: number;
  mcpToolsCount: number;
  discoverableCount: number;
}

let lastToolSelection: LastToolSelection | null = null;

export function setLastToolSelection(meta: LastToolSelection): void {
  lastToolSelection = meta;
}

export function getLastToolSelection(): LastToolSelection | null {
  return lastToolSelection;
}
