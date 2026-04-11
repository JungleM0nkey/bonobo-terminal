/**
 * Unit tests for AsyncLock — serial execution, timeout, cleanup,
 * error propagation, and queue draining.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { AsyncLock } from "../../utils/asyncLock.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Resolves after `ms` milliseconds. */
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Returns a promise + external resolve/reject handles. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("AsyncLock", () => {
  let lock: AsyncLock;

  beforeEach(() => {
    lock = new AsyncLock("test");
  });

  // ---- Sequential execution ------------------------------------------------

  it("executes a single operation and returns its result", async () => {
    const result = await lock.withLock(async () => 42, 5_000);
    expect(result).toBe(42);
  });

  it("executes operations sequentially (second waits for first)", async () => {
    const order: number[] = [];
    const gate = deferred();

    const first = lock.withLock(async () => {
      order.push(1);
      await gate.promise;
      order.push(2);
      return "first";
    }, 5_000);

    const second = lock.withLock(async () => {
      order.push(3);
      return "second";
    }, 5_000);

    // At this point the first operation holds the lock. Second is queued.
    // Give microtasks a tick to let both withLock calls register.
    await delay(10);
    expect(order).toEqual([1]); // only the first op has started

    gate.resolve();
    const [r1, r2] = await Promise.all([first, second]);

    expect(r1).toBe("first");
    expect(r2).toBe("second");
    expect(order).toEqual([1, 2, 3]);
  });

  // ---- Timeout behavior ----------------------------------------------------

  it("throws when operation exceeds timeout", async () => {
    const err = lock.withLock(async () => {
      await delay(500);
    }, 50);

    await expect(err).rejects.toThrow("timed out");
  });

  it("invokes onTimeout callback when operation times out", async () => {
    let callbackCalled = false;

    const err = lock.withLock(
      async () => { await delay(500); },
      50,
      () => { callbackCalled = true; },
    );

    await expect(err).rejects.toThrow("timed out");
    expect(callbackCalled).toBe(true);
  });

  it("releases lock after timeout so the next operation can proceed", async () => {
    // First op: will time out
    const first = lock.withLock(async () => {
      await delay(500);
      return "slow";
    }, 50);

    // Second op: should acquire the lock after the timeout releases it
    const second = lock.withLock(async () => "fast", 5_000);

    await expect(first).rejects.toThrow("timed out");
    const result = await second;
    expect(result).toBe("fast");
  });

  // ---- Error handling ------------------------------------------------------

  it("propagates errors from fn without leaving lock stuck", async () => {
    const boom = lock.withLock(async () => {
      throw new Error("kaboom");
    }, 5_000);

    await expect(boom).rejects.toThrow("kaboom");

    // Lock should be free for the next operation
    const result = await lock.withLock(async () => "recovered", 5_000);
    expect(result).toBe("recovered");
  });

  it("does not call onTimeout for non-timeout errors", async () => {
    let callbackCalled = false;

    const boom = lock.withLock(
      async () => { throw new Error("not a timeout"); },
      5_000,
      () => { callbackCalled = true; },
    );

    await expect(boom).rejects.toThrow("not a timeout");
    expect(callbackCalled).toBe(false);
  });

  // ---- Concurrent queue ----------------------------------------------------

  it("queues multiple concurrent operations and runs them in order", async () => {
    // Use a lock with higher queue depth to test serialization of 5 operations
    const deepLock = new AsyncLock("test-deep", 10);
    const order: number[] = [];

    const ops = Array.from({ length: 5 }, (_, i) =>
      deepLock.withLock(async () => {
        order.push(i);
        await delay(5);
        return i;
      }, 5_000),
    );

    const results = await Promise.all(ops);
    expect(results).toEqual([0, 1, 2, 3, 4]);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it("rejects when queue depth is exceeded", async () => {
    const narrowLock = new AsyncLock("test-narrow", 1);
    const gate = deferred<void>();

    // Hold the lock
    const first = narrowLock.withLock(async () => { await gate.promise; return "first"; }, 5_000);
    // Let the first op acquire the lock (drain .catch().then() microtask chain)
    await delay(0);
    // Fill the queue (depth 1)
    const second = narrowLock.withLock(async () => "second", 5_000);
    // This should be rejected — queue is full
    const third = narrowLock.withLock(async () => "third", 5_000);

    await expect(third).rejects.toThrow(/lock queue is full/);

    gate.resolve();
    expect(await first).toBe("first");
    expect(await second).toBe("second");
  });
});
