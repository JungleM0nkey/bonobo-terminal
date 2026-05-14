/**
 * streamReader.ts
 *
 * Reads an LLM SSE stream: decodes chunks, buffers partial SSE lines,
 * processes each complete event through StreamInterceptor, and dispatches
 * parsed events to the caller via callbacks.
 *
 * Extracted from roundExecutor.ts to isolate the low-level stream
 * consumption from the higher-level tool execution / stuck detection.
 */

import {
  StreamInterceptor,
  SSELineBuffer,
} from "../streamInterceptor.js";
import { armStallWatchdog } from "./stallWatchdog.js";
import { StreamMetricsTracker } from "./streamMetrics.js";
import { createLogger } from "../../../utils/logger.js";

import type { ToolCall } from "../../../types/index.js";

const log = createLogger("stream-reader");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Parsed usage stats from the LLM response. */
export type LLMUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

/** Callbacks invoked as events arrive from the SSE stream. */
export interface StreamCallbacks {
  /** Forward a content delta to the client. */
  onContentDelta: (delta: string) => Promise<void>;
  /** Forward a thinking/reasoning delta to the client. */
  onThinkingDelta: (delta: string) => Promise<void>;
  /** Called when a complete set of tool calls is detected. The callee
   *  should execute tools and return `true` to continue reading, or
   *  `false` to stop (e.g. client disconnected mid-tools).
   *  `contentSoFar` is the content accumulated before this tool call batch. */
  onToolCallsComplete: (
    toolCalls: ToolCall[],
    interceptor: StreamInterceptor,
    contentSoFar: string,
  ) => Promise<boolean>;
  /** Called when [DONE] arrives without tool calls, but the content may
   *  contain XML tool calls that need rescue. Return the rescued calls
   *  (possibly empty) -- if non-empty the reader re-enters the tool
   *  call handling path. */
  onStreamDone: (
    assistantContent: string,
    interceptor: StreamInterceptor,
  ) => Promise<ToolCall[]>;
  /** Check whether the client-side SSE connection has closed. */
  isStreamClosed: () => boolean;
  /** Called on the very first content delta (for TTFT telemetry). */
  onFirstContent?: () => void;
  /** Heartbeat callback -- marks progress for stall / health monitors. */
  markChunkReceived?: () => void;
  /** Live partial values of authored-content args (write_file/exec_script/exec_tool_chain).
   *  Fired after every chunk that advances a streaming-target arg. The receiver
   *  is expected to throttle/batch before forwarding to the client. */
  onToolCallArgDelta?: (
    deltas: Array<{
      id: string;
      name: string;
      argName: "content" | "script" | "code";
      partial: string;
    }>,
  ) => Promise<void>;
}

/** Outcome of reading the full SSE stream for one round. */
export interface StreamReadResult {
  /** Content accumulated during this read pass. */
  content: string;
  /** Whether one or more tool call batches were dispatched. */
  hasToolCalls: boolean;
  /** Usage stats from the LLM (last chunk that carried them). */
  usage: LLMUsage | null;
  /** Whether the stream reached [DONE] without pending tool work. */
  streamDone: boolean;
}

// ---------------------------------------------------------------------------
// Core reader
// ---------------------------------------------------------------------------

/**
 * Read an LLM SSE response body to completion, dispatching parsed events
 * through `callbacks`.
 *
 * The function owns the ReadableStream reader and guarantees it is released
 * (via `finally`) even on error. Callers receive a `StreamReadResult`
 * summarising what happened; errors are re-thrown after aborting the
 * provided `AbortController`.
 */
export async function readLLMStream(
  body: ReadableStream,
  stallTimeoutMs: number,
  callbacks: StreamCallbacks,
  abortCtrl: AbortController,
  opts?: {
    startInThinking?: boolean;
    /** Three-tier idle watchdog. The soft + hard timers fire `onIdleTier`
     *  as side-effects but DO NOT abort the stream — only `stallTimeoutMs`
     *  rejects. Both thresholds reset on every chunk that arrives. */
    warnTiers?: {
      softMs: number;
      hardMs: number;
      onIdleTier: (tier: "soft" | "hard", silentMs: number) => Promise<void> | void;
    };
    /** Called once per chunk read (whether content-bearing or not, but
     *  not on the trailing `done` notification). Use to reset the round-
     *  level abort timer so a slow-but-active stream isn't killed by the
     *  separate round timeout. */
    onChunkActivity?: () => void;
    /** Stream metrics tracker — populated as bytes + SSE events arrive
     *  so the caller can fold the final snapshot into round telemetry. */
    metrics?: StreamMetricsTracker;
  },
): Promise<StreamReadResult> {
  const interceptor = new StreamInterceptor(opts?.startInThinking);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const sseBuffer = new SSELineBuffer();
  const warnTiers = opts?.warnTiers;
  const onChunkActivity = opts?.onChunkActivity;
  const metrics = opts?.metrics;

  let assistantContent = "";
  let hasToolCalls = false;
  let usage: LLMUsage | null = null;
  let streamDone = false;
  let firstContentSeen = false;

  try {
    while (true) {
      // --- read with stall timeout ---
      // The watchdog races `reader.read()` against three timers per
      // iteration. Only the hard-cap timer rejects; soft + hard tiers
      // fire `onIdleTier` as a side-effect and leave the stream alive.
      // All timers reset implicitly when a chunk arrives because the
      // loop re-enters and arms a fresh watchdog.
      let done: boolean;
      let value: Uint8Array | undefined;
      {
        const watchdog = armStallWatchdog(stallTimeoutMs, warnTiers, (tier, err) =>
          log.warn(`onIdleTier(${tier}) threw: ${err.message}`),
        );
        try {
          ({ done, value } = await Promise.race([reader.read(), watchdog.rejection]));
        } finally {
          watchdog.clear();
        }
      }
      if (!done) {
        onChunkActivity?.();
        metrics?.recordChunk(value?.byteLength ?? 0);
      }

      // Get complete SSE data lines (buffering partial lines across chunks)
      const sseDataItems = done
        ? sseBuffer.flush()
        : sseBuffer.feed(decoder.decode(value, { stream: true }));
      if (sseDataItems.length > 0) metrics?.recordSseEvents(sseDataItems.length);

      for (const dataStr of sseDataItems) {
        if (callbacks.isStreamClosed()) {
          abortCtrl.abort(new Error("Client disconnected"));
          break;
        }
        const result = interceptor.processChunk(dataStr);

        // Forward thinking deltas to the client
        if (result.thinkingDelta) {
          callbacks.markChunkReceived?.();
          await callbacks.onThinkingDelta(result.thinkingDelta);
          if (callbacks.isStreamClosed()) break;
        }

        // Usage from each round's final chunk
        if (result.usage) {
          usage = result.usage;
        }

        // Forward content deltas to the client immediately
        if (result.contentDelta) {
          if (!firstContentSeen) {
            firstContentSeen = true;
            callbacks.onFirstContent?.();
          }
          callbacks.markChunkReceived?.();
          assistantContent += result.contentDelta;
          await callbacks.onContentDelta(result.contentDelta);
          if (callbacks.isStreamClosed()) break;
        }

        // Live arg preview deltas for streaming-target tools (write_file etc.)
        // Skip the XML in-flight sentinel — that preview has no real call id
        // yet and will be promoted to a real id on parse completion.
        if (callbacks.onToolCallArgDelta) {
          const previews = interceptor.getArgPreviews();
          if (previews.size > 0) {
            const deltas: Array<{
              id: string;
              name: string;
              argName: "content" | "script" | "code";
              partial: string;
            }> = [];
            for (const [id, p] of previews) {
              if (id === StreamInterceptor.XML_INFLIGHT_PREVIEW_ID) continue;
              deltas.push({ id, name: p.toolName, argName: p.argName, partial: p.partial });
            }
            if (deltas.length > 0) await callbacks.onToolCallArgDelta(deltas);
          }
        }

        // Tool call complete -- delegate to caller
        if (result.isToolCallComplete) {
          hasToolCalls = true;
          const toolCalls = interceptor.flushToolCalls();

          const shouldContinue = await callbacks.onToolCallsComplete(
            toolCalls,
            interceptor,
            assistantContent,
          );
          if (!shouldContinue) break;

          // Reset content for next round
          assistantContent = "";
        }

        if (result.isDone && !hasToolCalls) {
          // Defense-in-depth: rescue XML tool calls from content
          const rescued = await callbacks.onStreamDone(
            assistantContent,
            interceptor,
          );
          if (rescued.length > 0) {
            log.info(`Rescued ${rescued.length} XML tool call(s) from content stream`);
            hasToolCalls = true;
            for (let i = 0; i < rescued.length; i++) {
              const rc = rescued[i];
              interceptor.injectToolCall(i, rc.id, rc.name, rc.arguments);
            }
            const shouldContinue = await callbacks.onToolCallsComplete(
              interceptor.flushToolCalls(),
              interceptor,
              assistantContent,
            );
            if (shouldContinue) assistantContent = "";
            streamDone = !shouldContinue;
            break;
          }
          streamDone = true;
          break;
        }
      }

      if (streamDone || done) break;
    }
  } finally {
    reader.releaseLock();
  }

  return { content: assistantContent, hasToolCalls, usage, streamDone };
}
