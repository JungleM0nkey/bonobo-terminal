/**
 * Health check lifecycle for the llama-server process.
 *
 * Extracted from llamaManager.ts. Encapsulates interval management,
 * failure counting with exponential backoff, frozen-process detection,
 * and auto-recovery signalling.
 *
 * The monitor is generic: it accepts callbacks for status changes and
 * restart triggers, keeping LlamaManager as the sole owner of process
 * lifecycle state.
 */

import { LLM_BASE_URL } from "../client/llmService.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("llama-health");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const HEALTH_INTERVAL_MS = 2000;
const STARTUP_TIMEOUT_MS = 60_000;
/** Consecutive health failures required before declaring error. */
const HEALTH_FAIL_THRESHOLD = 3;
/** Max health check backoff interval (ms) after entering error state. */
const HEALTH_BACKOFF_MAX_MS = 30_000;
/** Consecutive degraded checks before auto-restart. */
const DEGRADED_THRESHOLD = 2;
/** Minimum stall duration (ms) before a health check marks the server degraded. */
const STALL_DETECT_MS = 30_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HealthStatus = "starting" | "running" | "error" | "stopped";

export interface HealthMonitorCallbacks {
  /** Called when the monitor wants to transition the manager's status. */
  onStatusChange: (status: "running" | "error", error?: string) => void;
  /** Called when inference appears frozen and a restart is needed. */
  onRestartNeeded: () => void;
  /** Return the current manager status. */
  getStatus: () => HealthStatus;
  /** Return the timestamp the server was started at. */
  getStartedAt: () => number;
  /** Return true if the managed process has already exited. */
  hasProcessExited: () => boolean;
  /** Return the managed process exit code (or null if still running). */
  getProcessExitCode: () => number | null;
}

// ---------------------------------------------------------------------------
// HealthMonitor class
// ---------------------------------------------------------------------------

export class HealthMonitor {
  private interval: ReturnType<typeof setInterval> | null = null;
  private _failCount = 0;
  private _intervalMs = HEALTH_INTERVAL_MS;
  private _inFlight = false;
  private _degradedCount = 0;

  // Frozen-process detection bookkeeping (fed by external callers)
  private _activeRequests = 0;
  private _lastChunkAt = 0;
  /** Timestamp when the most recent request started (for first-token hang detection). */
  private _requestStartedAt = 0;

  constructor(private readonly cb: HealthMonitorCallbacks) {}

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /** Start health checking at the default interval. Stops any existing timer first. */
  start(): void {
    this.stop();
    this._failCount = 0;
    this._intervalMs = HEALTH_INTERVAL_MS;
    this.interval = setInterval(() => this._check(), HEALTH_INTERVAL_MS);
  }

  /** Stop health checking entirely. */
  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  /** Restart the health check with a custom interval (used for backoff recovery). */
  restart(intervalMs: number): void {
    this.stop();
    this._intervalMs = intervalMs;
    this.interval = setInterval(() => this._check(), intervalMs);
  }

  /** Run a single health check immediately (non-blocking if one is in-flight). */
  async checkNow(): Promise<void> {
    if (this._inFlight) return;
    await this._check();
  }

  // -- Request activity tracking (fed by chatOrchestrator) --

  markRequestStart(): void {
    this._activeRequests++;
    this._requestStartedAt = Date.now();
  }

  markRequestEnd(): void {
    this._activeRequests = Math.max(0, this._activeRequests - 1);
    if (this._activeRequests === 0) {
      this._degradedCount = 0;
    }
  }

  markChunkReceived(): void {
    this._lastChunkAt = Date.now();
  }

  /** Reset degraded counter (e.g. on restart). */
  resetDegraded(): void {
    this._degradedCount = 0;
    this._activeRequests = 0;
  }

  // -----------------------------------------------------------------------
  // Inner health check
  // -----------------------------------------------------------------------

  private async _check(): Promise<void> {
    if (this._inFlight) return;
    this._inFlight = true;
    try {
      await this._checkInner();
    } finally {
      this._inFlight = false;
    }
  }

  private async _checkInner(): Promise<void> {
    const status = this.cb.getStatus();

    // If the managed process has exited, don't trust port health —
    // something else may have taken the port.
    if (this.cb.hasProcessExited()) {
      const code = this.cb.getProcessExitCode();
      this.cb.onStatusChange("error", `Managed process exited (code ${code}) but health check still running`);
      this._failCount = HEALTH_FAIL_THRESHOLD;
      this.restart(HEALTH_BACKOFF_MAX_MS);
      return;
    }

    try {
      const res = await fetch(`${LLM_BASE_URL}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        this._onHealthOk(status);
      } else if (res.status === 503 && this._activeRequests > 0) {
        // 503 "slots busy" during active inference is expected behaviour
        // for a single-slot server — treat as healthy, not failed.
        this._onHealthOk(status);
      } else {
        this._onHealthFail(status);
      }
    } catch {
      // Timeout or connection refused — if we're mid-inference the server
      // may simply be under heavy GPU load, use a softer failure threshold.
      if (this._activeRequests > 0 && this._failCount < HEALTH_FAIL_THRESHOLD) {
        this._failCount++;
        log.debug(`health check timeout during inference (${this._failCount}/${HEALTH_FAIL_THRESHOLD})`);
      } else {
        this._onHealthFail(status);
      }
    }
  }

  private _onHealthOk(status: HealthStatus): void {
    if (status === "starting") {
      this.cb.onStatusChange("running");
    } else if (status === "error") {
      log.info("server recovered — health check passing again");
      this.cb.onStatusChange("running");
    }

    // Reset failure tracking
    if (this._failCount > 0) {
      this._failCount = 0;
      if (this._intervalMs !== HEALTH_INTERVAL_MS) {
        this.restart(HEALTH_INTERVAL_MS);
      }
    }

    // Frozen process detection — also catches first-token hangs (when _lastChunkAt is 0
    // but a request has been active for > 2× stall threshold without producing any output).
    const now = Date.now();
    const hasStaleChunks = this._lastChunkAt > 0 && now - this._lastChunkAt > STALL_DETECT_MS;
    const hasFirstTokenHang = this._lastChunkAt === 0 && this._requestStartedAt > 0
      && now - this._requestStartedAt > STALL_DETECT_MS * 2;
    if (
      status === "running" &&
      this._activeRequests > 0 &&
      (hasStaleChunks || hasFirstTokenHang)
    ) {
      this._degradedCount++;
      log.warn(
        `degraded: health OK but no inference progress for ${Math.round((Date.now() - this._lastChunkAt) / 1000)}s ` +
        `(${this._degradedCount}/${DEGRADED_THRESHOLD})`,
      );
      if (this._degradedCount >= DEGRADED_THRESHOLD) {
        log.error("inference stuck — requesting restart");
        this._degradedCount = 0;
        this._activeRequests = 0;
        this.cb.onRestartNeeded();
        return;
      }
    } else if (this._degradedCount > 0 && this._activeRequests === 0) {
      this._degradedCount = 0;
    }
  }

  private _onHealthFail(status: HealthStatus): void {
    if (status === "starting") {
      const elapsed = Date.now() - this.cb.getStartedAt();
      if (elapsed > STARTUP_TIMEOUT_MS) {
        this.cb.onStatusChange("error", "Startup timeout — server did not become healthy within 60s");
        this.restart(HEALTH_BACKOFF_MAX_MS);
      }
    } else if (status === "running") {
      this._failCount++;
      if (this._failCount >= HEALTH_FAIL_THRESHOLD) {
        log.warn(
          `${this._failCount} consecutive health check failures — marking as error`,
        );
        this.cb.onStatusChange(
          "error",
          `Health check failed ${this._failCount} times — server stopped responding`,
        );
        const backoff = Math.min(
          HEALTH_INTERVAL_MS * Math.pow(2, this._failCount - HEALTH_FAIL_THRESHOLD),
          HEALTH_BACKOFF_MAX_MS,
        );
        this.restart(backoff);
      } else {
        log.warn(
          `health check failed (${this._failCount}/${HEALTH_FAIL_THRESHOLD})`,
        );
      }
    } else if (status === "error") {
      const backoff = Math.min(this._intervalMs * 2, HEALTH_BACKOFF_MAX_MS);
      if (backoff !== this._intervalMs) {
        this.restart(backoff);
      }
    }
  }
}
