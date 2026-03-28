/**
 * Async operation lock — serialises async lifecycle methods.
 *
 * Only one operation can execute at a time. Concurrent callers queue behind
 * the current one using promise chaining.
 *
 * If an operation exceeds `timeoutMs`, the lock is released and an optional
 * `onTimeout` callback is invoked for cleanup (e.g. killing a process,
 * setting an error state).
 */

import { getErrorMessage } from "./errorMessage.js";
import { createLogger } from "./logger.js";

export class AsyncLock {
  private _chain: Promise<void> = Promise.resolve();
  private readonly log;

  constructor(label: string) {
    this.log = createLogger(`lock:${label}`);
  }

  /**
   * Run `fn` under the lock with a timeout.
   *
   * @param fn        — async work to execute exclusively
   * @param timeoutMs — maximum wall-clock time for `fn` before timeout
   * @param onTimeout — optional cleanup callback invoked when `fn` times out
   */
  withLock<T>(
    fn: () => Promise<T>,
    timeoutMs: number,
    onTimeout?: () => void | Promise<void>,
  ): Promise<T> {
    const prev = this._chain;
    let resolve!: () => void;
    this._chain = new Promise<void>((r) => { resolve = r; });

    return prev.catch(() => {}).then(async () => {
      this.log.info("lock acquired");
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          fn(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Operation timed out after ${timeoutMs}ms`)),
              timeoutMs,
            );
          }),
        ]);
        clearTimeout(timer);
        return result;
      } catch (err) {
        clearTimeout(timer);
        const msg = getErrorMessage(err);
        if (msg.includes("timed out")) {
          this.log.error(`${msg} — force-cleaning up`);
          if (onTimeout) {
            try { await onTimeout(); } catch { /* cleanup is best-effort */ }
          }
        }
        throw err;
      } finally {
        this.log.info("lock released");
        resolve();
      }
    });
  }
}
