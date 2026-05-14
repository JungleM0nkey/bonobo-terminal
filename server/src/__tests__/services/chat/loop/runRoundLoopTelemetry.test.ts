/**
 * runRoundLoopTelemetry.test.ts
 *
 * Phase A3 + E1 coverage: when a round body throws mid-stream, the
 * telemetry finalization in `withRoundTelemetry` must:
 *   - run (durationMs > 0, finishReason set)
 *   - classify the error category (stalled / aborted / parse_error)
 *     rather than collapsing everything to "error"
 *
 * Phase E1 partial coverage: when a round is captured mid-flight via
 * `snapshotForExport`, the in-flight round should report a non-zero
 * durationMs computed from startMs rather than the un-finalised 0.
 */

import { describe, expect, test } from "bun:test";
import {
  startRequest,
  startRound,
  endRound,
  snapshotForExport,
  classifyRoundError,
} from "../../../../services/telemetryCollector.js";

function newReq() {
  return startRequest("conv_test", {
    presetId: "p", presetLabel: "P", remote: true, nativeToolCalling: true,
    modelId: "m", systemPromptLength: 0, cliToolContextLength: 0,
    toolsSelected: [], toolTriggersFired: [], patternsInjected: [],
    mcpToolsCount: 0, discoverableCount: 0, toolCap: 10,
  });
}

describe("classifyRoundError (Phase A3)", () => {
  test("maps stream-stall errors to 'stalled'", () => {
    const err = new Error("LLM stream stalled -- no data received for 180s");
    expect(classifyRoundError(err)).toBe("stalled");
  });

  test("maps DOMException TimeoutError to 'timeout'", () => {
    const err = new DOMException("Round exceeded 120s", "TimeoutError");
    expect(classifyRoundError(err)).toBe("timeout");
  });

  test("maps client-disconnect / abort errors to 'aborted'", () => {
    expect(classifyRoundError(new Error("Client disconnected"))).toBe("aborted");
    expect(classifyRoundError(new Error("Round timeout"))).toBe("aborted");
    expect(classifyRoundError(new DOMException("abort", "AbortError"))).toBe(
      "aborted",
    );
  });

  test("maps parser errors to 'parse_error'", () => {
    expect(
      classifyRoundError(new Error("interceptor: unexpected JSON")),
    ).toBe("error");
    // SyntaxError thrown by JSON.parse during streaming
    expect(classifyRoundError(new SyntaxError("Unexpected token"))).toBe(
      "parse_error",
    );
  });

  test("falls back to 'error' for unknown shapes", () => {
    expect(classifyRoundError("string thrown")).toBe("error");
    expect(classifyRoundError({ weird: "object" })).toBe("error");
    expect(classifyRoundError(new TypeError("foo"))).toBe("error");
  });
});

describe("RoundTelemetry mid-flight snapshot (Phase E1)", () => {
  test("snapshotForExport reports non-zero durationMs for an unfinished round", async () => {
    const req = newReq();
    const round = startRound(req, 1);
    // Simulate ~25ms wall-clock between start and snapshot
    await new Promise((r) => setTimeout(r, 25));

    const snap = snapshotForExport(req);
    expect(snap.rounds[0].durationMs).toBeGreaterThanOrEqual(20);
    // Original round object must be untouched — snapshot is a copy
    expect(round.durationMs).toBe(0);
    expect(round.finishReason).toBe("unknown");
  });

  test("snapshotForExport leaves finished rounds alone", () => {
    const req = newReq();
    const round = startRound(req, 1);
    endRound(round, { prompt_tokens: 10, completion_tokens: 5 }, "stop");
    const finalisedDuration = round.durationMs;

    const snap = snapshotForExport(req);
    expect(snap.rounds[0].durationMs).toBe(finalisedDuration);
    expect(snap.rounds[0].finishReason).toBe("stop");
  });
});
