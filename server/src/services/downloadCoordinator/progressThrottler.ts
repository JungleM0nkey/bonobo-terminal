export class ProgressThrottler {
  private lastReportAt = -Infinity;

  constructor(private readonly intervalMs: number) {}

  shouldReport(now: number = Date.now()): boolean {
    if (now - this.lastReportAt >= this.intervalMs) {
      this.lastReportAt = now;
      return true;
    }
    return false;
  }
}
