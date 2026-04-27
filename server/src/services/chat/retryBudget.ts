/**
 * Single-shot retry budget for the orchestrator's nudge and truncation paths.
 * Each `try*()` call returns `true` once and `false` thereafter for that path.
 */
export class RetryBudget {
  private nudgeUsed = false;
  private truncationUsed = false;

  tryNudge(): boolean {
    if (this.nudgeUsed) return false;
    this.nudgeUsed = true;
    return true;
  }

  tryTruncation(): boolean {
    if (this.truncationUsed) return false;
    this.truncationUsed = true;
    return true;
  }

  hasNudgeBudget(): boolean { return !this.nudgeUsed; }
  hasTruncationBudget(): boolean { return !this.truncationUsed; }
}
