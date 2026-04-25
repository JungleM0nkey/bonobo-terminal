/**
 * Generic circuit breaker. One instance per external service.
 * State machine: closed → open (after N failures in windowMs) → half-open (after openMs)
 *                 → closed (on probe success) / open (on probe fail).
 * Spec §10.
 */

import { createLogger } from "../../utils/logger.js";

const log = createLogger("skill-breaker");

export interface CircuitBreakerOptions {
  threshold?: number;
  windowMs?: number;
  openMs?: number;
}

type State = "closed" | "open" | "half-open";

export class CircuitBreaker {
  private _state: State = "closed";
  private failures: number[] = [];
  private openedAt = 0;
  private threshold: number;
  private windowMs: number;
  private openMs: number;

  constructor(private service: string, opts: CircuitBreakerOptions = {}) {
    this.threshold = opts.threshold ?? 3;
    this.windowMs = opts.windowMs ?? 10_000;
    this.openMs = opts.openMs ?? 30_000;
  }

  get state(): State {
    if (this._state === "open" && Date.now() - this.openedAt >= this.openMs) {
      this._state = "half-open";
      log.info(`${this.service}: open → half-open (window elapsed)`);
    }
    return this._state;
  }

  reset(): void {
    this._state = "closed";
    this.failures = [];
    this.openedAt = 0;
  }

  async call<T>(fn: () => Promise<T>, fallback: () => Promise<T> | T): Promise<T> {
    const currentState = this.state;
    if (currentState === "open") {
      log.info(`${this.service}: short-circuit (open)`);
      return await fallback();
    }

    try {
      const result = await fn();
      if (currentState === "half-open") {
        this._state = "closed";
        this.failures = [];
        log.info(`${this.service}: half-open → closed (probe success)`);
      }
      return result;
    } catch (err) {
      this.recordFailure();
      if (currentState === "half-open") {
        this._state = "open";
        this.openedAt = Date.now();
        log.info(`${this.service}: half-open → open (probe failure: ${String(err).slice(0, 80)})`);
      } else if (this._state === "closed" && this.failures.length >= this.threshold) {
        this._state = "open";
        this.openedAt = Date.now();
        log.info(`${this.service}: closed → open (${this.failures.length} failures in ${this.windowMs}ms)`);
      }
      return await fallback();
    }
  }

  private recordFailure(): void {
    const now = Date.now();
    this.failures.push(now);
    const cutoff = now - this.windowMs;
    this.failures = this.failures.filter((t) => t >= cutoff);
  }
}
