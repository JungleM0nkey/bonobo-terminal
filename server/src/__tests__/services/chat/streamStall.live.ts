/**
 * streamStall.live.ts — Phase F2 (2026-05-13 chat-stream-reliability roadmap).
 *
 * End-to-end coverage that an upstream SSE provider that goes silent
 * after the first chunk produces the right server-side reaction:
 *
 *   1. The first content chunk is decoded + dispatched normally.
 *   2. The soft idle tier fires after `softMs` of silence (callback only —
 *      no rejection).
 *   3. The hard idle tier fires after `hardMs` (callback only).
 *   4. The hard cap rejects with "stream stalled" after `stallTimeoutMs`.
 *
 * Runs against an in-process Bun HTTP server (no HuggingFace, no Ollama)
 * so the only thing under test is the integration between
 * `readLLMStream` and `armStallWatchdog`. Thresholds are scaled down
 * (soft=80ms / hard=160ms / abort=300ms) so the whole test stays
 * well under a second.
 *
 * Why `.live.ts` and not `.test.ts`:
 *   - Bun's process-global `mock.module()` registry (see
 *     `roundExecutor.test.ts`) shadows `streamReader.js` when the parent
 *     test suite runs. Putting this end-to-end stack in `.live.ts` keeps
 *     it out of the polluted `bun test` invocation and into the opt-in
 *     `bun run test:live` runner instead, where it sees the real module.
 *   - The roadmap (F2) explicitly calls for this to be `.live`-gated.
 */

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { readLLMStream } from "../../../services/chat/transport/streamReader.js";

let server: ReturnType<typeof Bun.serve> | null = null;
let baseUrl = "";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch() {
      // SSE-style body: one chunk then never-resolving keep-open. The
      // ReadableStream's pull returns a promise that never settles after
      // the first chunk, emulating an upstream LLM that opened the
      // channel, wrote one delta, and went silent.
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: "first " } }] })}\n\n`,
            ),
          );
        },
        pull() {
          return new Promise<void>(() => {});
        },
      });
      return new Response(body, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        },
      });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop();
});

describe("streamStall — in-process SSE server", () => {
  it("fires soft + hard idle callbacks then rejects at the hard cap", async () => {
    const res = await fetch(baseUrl);
    if (!res.body) throw new Error("server returned no body");
    // fetch's body is the DOM ReadableStream; readLLMStream is typed
    // against the node:stream/web variant. Cast at the boundary —
    // identical structural type, divergent type-namespace.
    const body = res.body as unknown as ReadableStream;

    const tiers: Array<{ tier: "soft" | "hard"; silentMs: number }> = [];
    const contents: string[] = [];

    const start = Date.now();
    const abortCtrl = new AbortController();
    await expect(
      readLLMStream(
        body,
        /* stallTimeoutMs */ 300,
        {
          onContentDelta: async (delta) => { contents.push(delta); },
          onThinkingDelta: async () => {},
          onToolCallsComplete: async () => true,
          onStreamDone: async () => [],
          isStreamClosed: () => false,
        },
        abortCtrl,
        {
          warnTiers: {
            softMs: 80,
            hardMs: 160,
            onIdleTier: (tier, silentMs) => { tiers.push({ tier, silentMs }); },
          },
        },
      ),
    ).rejects.toThrow(/stalled/);
    const elapsed = Date.now() - start;

    // First chunk landed before silence
    expect(contents.join("")).toBe("first ");

    // Both tiers fired in order
    expect(tiers.map((t) => t.tier)).toEqual(["soft", "hard"]);

    // Hard cap fired close to its threshold (allow CI jitter)
    expect(elapsed).toBeGreaterThanOrEqual(290);
    expect(elapsed).toBeLessThan(2_000);
  });
});
