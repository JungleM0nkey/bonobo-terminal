interface SessionState {
  cwd: string;
  filesModified: string[];
  recentActions: string[];
  currentTask: string | null;
  errorsEncountered: string[];
  /** The user's latest message — used by intent-driven filtering in web tools. */
  currentQuery: string | null;
  /** Tool trigger labels from the previous request — carried forward for
   *  follow-up messages like "dig more" that lack trigger keywords. */
  previousTriggers: string[];
  /** How many turns since the last message that matched its own triggers.
   *  Triggers decay after MAX_TRIGGER_CARRY turns of not re-firing. */
  triggerStaleness: number;
  /** Whether web scraping is currently degraded (3+ consecutive failures). */
  scrapingDegraded: boolean;
  /** Explicit project ID selected by the user for this conversation.
   *  When set, artifact-producing tools route files/scripts to this project
   *  instead of auto-creating a new one keyed by cwd. */
  projectId?: string;
}

/**
 * Lightweight session state tracker.
 * Updated after each tool call to provide "what was I working on?" context.
 * Serializes to ~100-200 tokens for injection into the system prompt.
 */
export class SessionStateTracker {
  private state: SessionState;

  /** Triggers decay after this many turns without re-matching. */
  private static MAX_TRIGGER_CARRY = 3;

  constructor(cwd: string) {
    this.state = {
      cwd,
      filesModified: [],
      recentActions: [],
      currentTask: null,
      errorsEncountered: [],
      currentQuery: null,
      previousTriggers: [],
      triggerStaleness: 0,
      scrapingDegraded: false,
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
   * Update carried triggers after tool selection for a new request.
   * If the current message matched triggers on its own, reset staleness.
   * If it didn't, increment staleness and eventually expire the carried triggers.
   */
  updateTriggers(currentTriggers: string[]): void {
    if (currentTriggers.length > 0) {
      // Current message matched its own triggers — store and reset staleness
      this.state.previousTriggers = currentTriggers;
      this.state.triggerStaleness = 0;
    } else {
      // No match this turn — increment staleness
      this.state.triggerStaleness++;
      if (this.state.triggerStaleness >= SessionStateTracker.MAX_TRIGGER_CARRY) {
        this.state.previousTriggers = [];
      }
    }
  }

  /** Get triggers from previous requests (for carry-forward). */
  getPreviousTriggers(): string[] {
    return this.state.previousTriggers;
  }

  /** Mark scraping as degraded (called when 3+ scrapes fail). */
  setScrapingDegraded(degraded: boolean): void {
    this.state.scrapingDegraded = degraded;
  }

  /** Whether scraping is currently degraded. */
  isScrapingDegraded(): boolean {
    return this.state.scrapingDegraded;
  }

  /** Set the explicit project ID for this conversation session. */
  setProjectId(projectId: string): void {
    this.state.projectId = projectId;
  }

  /** Get the explicit project ID, if set. */
  getProjectId(): string | undefined {
    return this.state.projectId;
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
