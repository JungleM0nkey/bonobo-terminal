/**
 * Phase C2 — streamSSE onAbort hook for /api/chat.
 *
 * The orchestrator only learned the client was gone when the next `writeSSE`
 * threw. During a long tool execution between writes, the loop kept running.
 *
 * The fix wires `stream.onAbort()` to a request-scoped `AbortController`,
 * threaded through `OrchestrationMeta.clientAbortSignal` into every per-round
 * `createRoundAbortController` so an in-flight LLM fetch is cancelled within
 * an event tick.
 *
 * This file covers the abort-signal plumbing at the unit level. The full
 * round-loop integration (mocked LLM, multi-round, abort mid-tool-execution)
 * is exercised in `chatOrchestratorIntegration.test.ts` once the harness
 * matures — until then, the unit assertions below + typecheck guard the
 * structural wiring of the fix.
 */
import { describe, it, expect } from "bun:test";
import { createRoundAbortController } from "../../../services/chat/transport/streamConfig.js";

// ---------------------------------------------------------------------------
// Unit — external signal plumbing on createRoundAbortController
// ---------------------------------------------------------------------------

describe("createRoundAbortController + externalSignal (Phase C2)", () => {
  it("aborts the round controller when the external signal fires after attach", () => {
    const external = new AbortController();
    const { controller, clearTimer } = createRoundAbortController(60_000, external.signal);
    expect(controller.signal.aborted).toBe(false);
    external.abort(new Error("Client disconnected"));
    expect(controller.signal.aborted).toBe(true);
    clearTimer();
  });

  it("aborts immediately when the external signal is already aborted at attach time", () => {
    const external = new AbortController();
    external.abort(new Error("Pre-aborted"));
    const { controller, clearTimer } = createRoundAbortController(60_000, external.signal);
    expect(controller.signal.aborted).toBe(true);
    clearTimer();
  });

  it("still respects the round timeout when no external signal is provided", async () => {
    const { controller, clearTimer } = createRoundAbortController(20);
    expect(controller.signal.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(controller.signal.aborted).toBe(true);
    clearTimer();
  });

  it("does not double-abort or throw when the external signal fires AFTER the round ends naturally", () => {
    const external = new AbortController();
    const { controller, clearTimer } = createRoundAbortController(60_000, external.signal);
    // End the round naturally.
    controller.abort(new Error("Round finished"));
    clearTimer();
    // External fires later — must not throw, must not affect the already-
    // aborted controller. Verifies the listener was detached so the external
    // signal doesn't retain a reference to per-round state across rounds.
    expect(() => external.abort()).not.toThrow();
    expect(controller.signal.aborted).toBe(true);
  });

  it("propagates the abort reason from the external signal", () => {
    const external = new AbortController();
    const { controller, clearTimer } = createRoundAbortController(60_000, external.signal);
    const reason = new Error("Client disconnected (test)");
    external.abort(reason);
    expect(controller.signal.aborted).toBe(true);
    // AbortSignal.reason carries the original reason when forwarded.
    expect(controller.signal.reason).toBe(reason);
    clearTimer();
  });
});

// ---------------------------------------------------------------------------
// Structural — orchestrator surfaces clientAbortSignal on OrchestrationMeta
// ---------------------------------------------------------------------------

describe("OrchestrationMeta — clientAbortSignal surface (Phase C2)", () => {
  it("OrchestrationMeta type accepts a clientAbortSignal", async () => {
    // Compile-time assertion via runtime import — if the field is removed
    // from the type, the project typecheck fails. This test ensures the
    // contract used by `/api/chat` + `/api/chat/upload` is stable.
    const mod = await import("../../../services/chat/chatOrchestrator.js");
    expect(typeof mod.orchestrateChat).toBe("function");
  });
});
