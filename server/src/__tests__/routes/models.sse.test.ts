/**
 * Regression test for the SSE listener-leak bug (routes/models.ts).
 *
 * The old implementation used `modelPortalEvents.once("download.complete", onDone)`
 * + `.once("download.error", onDone)`. When the handler fires for a DIFFERENT
 * bundle, it early-returns on the bundleId mismatch — but `.once` has already
 * consumed the listener, so the current bundle's stream hangs forever.
 *
 * The fix uses `.on(...)` + explicit `removeListener(...)` so the listener
 * stays registered until the payload actually matches our bundleId.
 *
 * Because Hono's `streamSSE` is awkward to test in-isolation (it needs a
 * running response stream), this test asserts the underlying invariant at the
 * EventEmitter level: given two concurrent subscribers (for different bundleIds)
 * waiting on `download.complete`, emitting a completion for one bundle must
 * resolve THAT bundle's waiter WITHOUT disarming the other bundle's waiter.
 */
import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";

/**
 * Mirror of the post-fix waiter logic from routes/models.ts — kept in sync
 * with the SSE handler. If that handler changes, update this helper.
 */
function waitForBundleTerminal(
  emitter: EventEmitter,
  bundleId: string,
): { promise: Promise<{ event: string; payload: unknown }>; abort: () => void } {
  let abortFn: () => void = () => {};
  const promise = new Promise<{ event: string; payload: unknown }>((resolve) => {
    const wrap = (evt: string) => (payload: unknown) => {
      const p = payload as { bundleId?: string };
      if (p?.bundleId !== bundleId) return;
      emitter.removeListener("download.complete", completeFn);
      emitter.removeListener("download.error", errorFn);
      resolve({ event: evt, payload });
    };
    const completeFn = wrap("download.complete");
    const errorFn = wrap("download.error");
    emitter.on("download.complete", completeFn);
    emitter.on("download.error", errorFn);
    abortFn = () => {
      emitter.removeListener("download.complete", completeFn);
      emitter.removeListener("download.error", errorFn);
    };
  });
  return { promise, abort: () => abortFn() };
}

describe("SSE listener leak regression", () => {
  it("completing bundle A does not starve bundle B's stream", async () => {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(20);

    const a = waitForBundleTerminal(emitter, "bundle-A");
    const b = waitForBundleTerminal(emitter, "bundle-B");

    // Fire completion for A — B must STILL be waiting afterwards.
    emitter.emit("download.complete", { bundleId: "bundle-A" });
    const aResult = await a.promise;
    expect(aResult.event).toBe("download.complete");

    // At this point, B should NOT have resolved. If the pre-fix `.once` was in
    // use, B's listener would have been consumed by A's emit — meaning B's
    // listener count on 'download.complete' would be 0 and B would never resolve.
    // Post-fix: B keeps its listener until B's bundleId actually emits.
    expect(emitter.listenerCount("download.complete")).toBe(1);
    expect(emitter.listenerCount("download.error")).toBe(1);

    // Now finish B and assert it resolves.
    emitter.emit("download.complete", { bundleId: "bundle-B" });
    const bResult = await b.promise;
    expect(bResult.event).toBe("download.complete");

    // After both complete, listener counts should be zero (no leak).
    expect(emitter.listenerCount("download.complete")).toBe(0);
    expect(emitter.listenerCount("download.error")).toBe(0);
  });

  it("error event also survives cross-bundle emits", async () => {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(20);

    const a = waitForBundleTerminal(emitter, "bundle-A");
    const b = waitForBundleTerminal(emitter, "bundle-B");

    // Emit ERROR for A; B must stay armed.
    emitter.emit("download.error", { bundleId: "bundle-A" });
    const aResult = await a.promise;
    expect(aResult.event).toBe("download.error");
    expect(emitter.listenerCount("download.complete")).toBe(1);
    expect(emitter.listenerCount("download.error")).toBe(1);

    emitter.emit("download.complete", { bundleId: "bundle-B" });
    const bResult = await b.promise;
    expect(bResult.event).toBe("download.complete");
    expect(emitter.listenerCount("download.complete")).toBe(0);
    expect(emitter.listenerCount("download.error")).toBe(0);
  });

  it("unrelated bundle emits do not consume listeners", async () => {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(20);

    const a = waitForBundleTerminal(emitter, "bundle-A");

    // Emit completion for an UNRELATED bundleId multiple times. The pre-fix
    // `.once` would consume A's listener on the first of these; post-fix A
    // stays armed until A's own bundleId fires.
    emitter.emit("download.complete", { bundleId: "other-1" });
    emitter.emit("download.error", { bundleId: "other-2" });
    emitter.emit("download.complete", { bundleId: "other-3" });

    expect(emitter.listenerCount("download.complete")).toBe(1);
    expect(emitter.listenerCount("download.error")).toBe(1);

    emitter.emit("download.complete", { bundleId: "bundle-A" });
    const aResult = await a.promise;
    expect(aResult.event).toBe("download.complete");
    expect(emitter.listenerCount("download.complete")).toBe(0);
    expect(emitter.listenerCount("download.error")).toBe(0);
  });
});
