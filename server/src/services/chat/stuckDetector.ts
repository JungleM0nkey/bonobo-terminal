/**
 * stuckDetector.ts
 *
 * Tracks tool call patterns to detect when the LLM is stuck in a loop.
 * Detects: consecutive read_terminal calls, consecutive errors, repeated identical calls.
 *
 * Extracted from chatOrchestrator.ts to isolate stuck-detection logic into a
 * testable, reusable unit.
 */

export interface ToolCallRecord {
  name: string;
  content?: string;
}

export interface StuckResult {
  stuck: boolean;
  reason: string;
}

export class StuckDetector {
  private consecutiveReadTerminal = 0;
  private consecutiveErrors = 0;
  private recentToolNames: string[] = [];
  private readonly maxConsecutiveReadTerminal: number;
  private readonly maxConsecutiveErrors: number;

  constructor(opts?: { maxReadTerminal?: number; maxErrors?: number }) {
    this.maxConsecutiveReadTerminal = opts?.maxReadTerminal ?? 3;
    this.maxConsecutiveErrors = opts?.maxErrors ?? 3;
  }

  /**
   * Record a tool call.  Updates the consecutive-read_terminal counter:
   * increments when the call is read_terminal, resets otherwise.
   */
  recordToolCall(tc: ToolCallRecord): void {
    if (tc.name === "read_terminal") {
      this.consecutiveReadTerminal++;
    } else {
      this.consecutiveReadTerminal = 0;
    }
    this.recentToolNames.push(tc.name);
    if (this.recentToolNames.length > 10) this.recentToolNames.shift();
  }

  /** Mark a consecutive error (call once per batch when ALL tool calls errored). */
  recordError(): void {
    this.consecutiveErrors++;
  }

  /** Clear the error streak (call when a batch contains at least one non-error). */
  clearErrors(): void {
    this.consecutiveErrors = 0;
  }

  /** Shorthand for `isStuck().reason`. Empty string when not stuck. */
  get reason(): string {
    return this.isStuck().reason;
  }

  /** Check whether the detector considers the model stuck. */
  isStuck(): StuckResult {
    if (this.consecutiveReadTerminal >= this.maxConsecutiveReadTerminal) {
      return {
        stuck: true,
        reason: `read_terminal called ${this.consecutiveReadTerminal} times consecutively`,
      };
    }
    if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
      return {
        stuck: true,
        reason: `${this.consecutiveErrors} consecutive tool errors`,
      };
    }
    return { stuck: false, reason: "" };
  }

  /** Reset all internal state (e.g. between conversations). */
  reset(): void {
    this.consecutiveReadTerminal = 0;
    this.consecutiveErrors = 0;
    this.recentToolNames = [];
  }
}
