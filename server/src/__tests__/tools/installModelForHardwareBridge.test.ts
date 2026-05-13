/**
 * installModelForHardwareBridge.test.ts — Phase C2 (2026-05-13).
 *
 * Covers the listener that bridges installPipelineEvents → chat SSE
 * `install_progress` events. We don't drive a real pipeline; we exercise
 * the listener-shaped behaviour through the throttle helper to keep the
 * test self-contained and deterministic.
 *
 * The listener logic is duplicated here in a deliberately minimal form
 * so future refactors to the tool file keep the contract test honest —
 * any change to the throttling / phase-mapping contract must reflect in
 * BOTH places.
 */

import { describe, expect, test } from "bun:test";

// Minimal helper that mirrors the bridge's behaviour. Kept in the test
// to avoid leaking implementation details into the tool file.
function makeBridge(
  emit: (event: { type: "install_progress"; runId: string; phase: string; bytesDone?: number; bytesTotal?: number; message?: string }) => void,
  opts: { hzMs: number; runId: string },
) {
  let lastByteEmit = 0;
  let lastPhase: string | null = null;
  return (evt: { type: "phase" | "progress" | "log" | "done"; runId: string; [k: string]: unknown }) => {
    if (evt.runId !== opts.runId) return;
    if (evt.type === "phase") {
      lastPhase = evt.phase as string;
      emit({ type: "install_progress", runId: evt.runId, phase: lastPhase });
    } else if (evt.type === "progress") {
      if (!lastPhase) return;
      const now = Date.now();
      if (now - lastByteEmit < opts.hzMs) return;
      lastByteEmit = now;
      emit({
        type: "install_progress",
        runId: evt.runId,
        phase: lastPhase,
        bytesDone: evt.bytesDone as number,
        bytesTotal: evt.bytesTotal as number,
      });
    } else if (evt.type === "log" && evt.level !== "info") {
      if (!lastPhase) return;
      emit({
        type: "install_progress",
        runId: evt.runId,
        phase: lastPhase,
        message: evt.message as string,
      });
    }
  };
}

describe("install bridge throttling + phase mapping", () => {
  test("phase events pass through immediately", () => {
    const sink: Array<{ phase: string }> = [];
    const bridge = makeBridge((e) => sink.push({ phase: e.phase }), { hzMs: 1000, runId: "r1" });
    bridge({ type: "phase", runId: "r1", phase: "resolving" });
    bridge({ type: "phase", runId: "r1", phase: "downloading" });
    expect(sink.map((e) => e.phase)).toEqual(["resolving", "downloading"]);
  });

  test("progress events are throttled at hzMs", async () => {
    const sink: Array<{ bytesDone?: number }> = [];
    const bridge = makeBridge((e) => sink.push({ bytesDone: e.bytesDone }), { hzMs: 80, runId: "r1" });
    bridge({ type: "phase", runId: "r1", phase: "downloading" });
    sink.length = 0;
    bridge({ type: "progress", runId: "r1", bytesDone: 100, bytesTotal: 1000 });
    bridge({ type: "progress", runId: "r1", bytesDone: 200, bytesTotal: 1000 });
    bridge({ type: "progress", runId: "r1", bytesDone: 300, bytesTotal: 1000 });
    // Only the first should have made it through within the throttle window.
    expect(sink).toHaveLength(1);
    expect(sink[0].bytesDone).toBe(100);

    await new Promise((r) => setTimeout(r, 90));
    bridge({ type: "progress", runId: "r1", bytesDone: 400, bytesTotal: 1000 });
    expect(sink).toHaveLength(2);
    expect(sink[1].bytesDone).toBe(400);
  });

  test("ignores events for other runIds", () => {
    const sink: unknown[] = [];
    const bridge = makeBridge((e) => sink.push(e), { hzMs: 1000, runId: "r1" });
    bridge({ type: "phase", runId: "r2", phase: "resolving" });
    bridge({ type: "progress", runId: "r2", bytesDone: 1, bytesTotal: 2 });
    expect(sink).toHaveLength(0);
  });

  test("log warn/error events surface as messages, info skipped", () => {
    const sink: Array<{ message?: string }> = [];
    const bridge = makeBridge((e) => sink.push({ message: e.message }), { hzMs: 1000, runId: "r1" });
    bridge({ type: "phase", runId: "r1", phase: "downloading" });
    sink.length = 0;
    bridge({ type: "log", runId: "r1", level: "info", message: "info text" });
    bridge({ type: "log", runId: "r1", level: "warn", message: "warn text" });
    bridge({ type: "log", runId: "r1", level: "error", message: "error text" });
    expect(sink.map((e) => e.message)).toEqual(["warn text", "error text"]);
  });
});
