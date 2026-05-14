/**
 * round/executeRound.ts
 *
 * Execute one streaming round: read LLM response, forward content, handle
 * tool calls, and return the round outcome.
 */

import { readLLMStream } from "../transport/streamReader.js";
import { StreamMetricsTracker } from "../transport/streamMetrics.js";
import { createLogger } from "../../../utils/logger.js";
import { emitChatEvent } from "../sseEmitter.js";
import { llamaManager } from "../../llama/index.js";
import { getSessionState } from "../../sessionState.js";
import { recordTTFT } from "../../telemetryCollector.js";
import type { RoundTelemetry, RequestTelemetry } from "../../telemetryCollector.js";
import { WRAP_UP_NUDGE_ROUND } from "./roundState.js";
import type { RoundStateStore } from "./roundState.js";
import type { RoundToolContext, RoundContext, RoundResult } from "./types.js";
import { executeToolBatch, type ExecuteToolBatchDeps } from "./toolBatchExecutor.js";
import { processStuckDetection } from "./stuckDetection.js";
import { classifyAndReportStreamError } from "./streamErrorClassifier.js";

export type ExecuteRoundDeps = ExecuteToolBatchDeps;

const log = createLogger("round-executor");

/**
 * Execute one streaming round: read LLM response, forward content, handle
 * tool calls, and return the round outcome.
 *
 * The caller (orchestrateChat) owns the while-loop, compaction, and
 * finalization. This function owns everything from the first SSE chunk
 * to the last tool result of a single round.
 */
export async function executeRound(
  llmResponse: Response,
  state: RoundStateStore,
  context: RoundContext,
  roundAbortCtrl: AbortController,
  reqTelemetry: RequestTelemetry,
  currentRound: RoundTelemetry | null,
  writeSSE: (data: string) => Promise<void>,
  deps: ExecuteRoundDeps = {},
): Promise<RoundResult> {
  const {
    conversationId,
    logTag,
    uploadedImagePath,
    isLocalRequest,
    isRemote,
    stallTimeoutMs,
    stallWarnSoftMs,
    stallWarnHardMs,
    resetRoundTimer,
  } = context;

  const toolCtx: RoundToolContext = { conversationId, uploadedImagePath };

  if (!llmResponse.body) {
    await emitChatEvent(writeSSE, {
      type: "error",
      error: "No response body from LLM",
    });
    await writeSSE("[DONE]");
    return { hasToolCalls: false, assistantContent: "", roundUsage: null, streamDone: true, finishReason: "error" };
  }

  // --- Throttled tool_call_delta emission (~80ms, mirrors content flush cadence) ---
  // Buffers the latest partial value per tool call id (full accumulated value).
  // Cancelled when tool_calls completes — that event carries the final args
  // and supersedes any in-flight delta. The `cancelled` flag also short-
  // circuits an in-flight async flush, so a delta can't arrive after tool_calls.
  const argDeltaBuffer = new Map<
    string,
    { name: string; argName: "content" | "script" | "code"; partial: string }
  >();
  let argDeltaTimer: ReturnType<typeof setTimeout> | null = null;
  let argDeltaCancelled = false;
  const flushArgDeltas = async () => {
    argDeltaTimer = null;
    if (argDeltaCancelled || argDeltaBuffer.size === 0) return;
    const snapshot = Array.from(argDeltaBuffer.entries());
    for (const [id, p] of snapshot) {
      if (argDeltaCancelled) return;
      await emitChatEvent(writeSSE, {
        type: "tool_call_delta",
        tool_call_id: id,
        name: p.name,
        arg: p.argName,
        partial: p.partial,
      });
    }
  };
  const scheduleArgDeltaFlush = () => {
    if (argDeltaTimer !== null || argDeltaCancelled) return;
    argDeltaTimer = setTimeout(() => {
      void flushArgDeltas();
    }, 80);
  };
  const cancelArgDeltaFlush = () => {
    argDeltaCancelled = true;
    if (argDeltaTimer !== null) {
      clearTimeout(argDeltaTimer);
      argDeltaTimer = null;
    }
    argDeltaBuffer.clear();
  };

  // --- Per-round stream metrics (Phase E1, 2026-05-13). Folded into
  // currentRound both at end-of-round (success path) and inside the
  // error catch below so a stalled round still gets metrics. ---
  const metrics = new StreamMetricsTracker();
  const foldMetricsIntoRound = (): void => {
    if (!currentRound) return;
    const s = metrics.snapshot();
    currentRound.lastChunkMs = s.lastChunkMs;
    currentRound.streamByteCount = s.streamByteCount;
    currentRound.sseEventCount = s.sseEventCount;
    currentRound.gapsMs = s.gapsMs;
  };

  // --- Read the SSE stream via the extracted reader ---
  let streamResult;
  try {
    streamResult = await readLLMStream(
      llmResponse.body as ReadableStream,
      stallTimeoutMs,
      {
        onContentDelta: async (delta) => {
          state.appendContent(delta);
          await emitChatEvent(writeSSE, { type: "content", content: delta });
        },
        onThinkingDelta: async (delta) => {
          state.appendThinking(delta);
          await emitChatEvent(writeSSE, { type: "thinking", content: delta });
        },
        onToolCallArgDelta: async (deltas) => {
          for (const d of deltas) {
            argDeltaBuffer.set(d.id, { name: d.name, argName: d.argName, partial: d.partial });
          }
          scheduleArgDeltaFlush();
        },
        onToolCallsComplete: async (toolCalls, _interceptor, contentSoFar) => {
          // Cancel any pending streaming-arg flush — the final tool_calls
          // event below carries the complete arguments and supersedes deltas.
          cancelArgDeltaFlush();

          // Roll back content from this tool-call round.  The content was
          // streamed live to the client (for real-time display) but should
          // NOT persist in the final message — it often contains leaked tool
          // call argument content (e.g. GLM-5.1 emits write_file content as
          // both delta.content AND delta.tool_calls simultaneously).  The
          // content is preserved in the message history as the assistant
          // message's `content` field alongside the tool_calls array.
          if (contentSoFar) {
            const rollbackLen = contentSoFar.length;
            state.rollbackContent(rollbackLen);
            await emitChatEvent(writeSSE, {
              type: "content_rollback",
              chars: rollbackLen,
            });
          }

          // Notify frontend about tool calls
          await emitChatEvent(writeSSE, {
            type: "tool_calls",
            calls: toolCalls.map((t) => ({
              id: t.id,
              name: t.name,
              arguments: t.arguments,
            })),
          });
          if (state.isStreamClosed()) return false;

          // Append assistant message with tool calls (once)
          state.appendMessage({
            role: "assistant",
            content: contentSoFar || null,
            tool_calls: toolCalls.map((t) => ({
              id: t.id,
              type: "function" as const,
              function: {
                name: t.name,
                arguments: JSON.stringify(t.arguments),
              },
            })),
          });

          // Execute tools and append results
          await executeToolBatch(
            toolCalls, state, toolCtx, context, roundAbortCtrl,
            currentRound, writeSSE, deps,
          );

          // Inject scraping-unavailable warning after 3+ consecutive failures.
          // Prevents the model from fabricating answers from search snippets.
          if (state.getScrapeFailures() >= 3 && !state.isScrapeWarningInjected()) {
            state.markScrapeWarningInjected();
            // Set session-level flag so save_memory can tag unverified content
            getSessionState(conversationId).setScrapingDegraded(true);
            state.appendMessage({
              role: "user",
              content:
                "[System] Web scraping has failed multiple times. The scraping service may be down. " +
                "Do NOT synthesize an answer from search snippets alone — tell the user you were unable " +
                "to read the source pages and can only provide search-snippet-level information. " +
                "Do NOT call web_scrape again with the same URLs.",
            });
          }

          // --- Stuck detection ---
          processStuckDetection(toolCalls, state, logTag, conversationId);

          // Wrap-up nudge: after N tool-calling rounds, tell the model to produce output
          if (state.getRoundNumber() >= WRAP_UP_NUDGE_ROUND) {
            const stuckCheck = state.getStuckDetector().isStuck();
            if (!stuckCheck.stuck) {
              log.warn(
                `${logTag} Round ${state.getRoundNumber()} -- injecting wrap-up nudge`,
                conversationId,
              );
              state.appendMessage({
                role: "user",
                content:
                  "[System] You have used many tool rounds. Stop gathering information and present your answer now. " +
                  "Output any diagrams as inline mermaid code blocks in your response -- do not write files.",
              });
            }
          }

          return !state.isStreamClosed();
        },
        onStreamDone: async (assistantContent, interceptor) => {
          const rescued = interceptor.rescueXmlToolCalls(assistantContent);
          if (rescued.length > 0) {
            log.info(`${logTag} Rescued ${rescued.length} XML tool call(s) from content stream`);
          }
          return rescued;
        },
        isStreamClosed: () => state.isStreamClosed(),
        onFirstContent: () => {
          if (currentRound && currentRound.ttftMs === null) {
            recordTTFT(reqTelemetry, currentRound.startMs);
          }
        },
        markChunkReceived: isLocalRequest
          ? () => llamaManager.markChunkReceived()
          : undefined,
      },
      roundAbortCtrl,
      {
        startInThinking: context.thinkInTemplate,
        // Three-tier idle watchdog (Phase A1, 2026-05-13). Both warns
        // emit a `stream_warning` SSE event with distinct tiers; the UI
        // renders soft as a subtle "still thinking" cue and hard as an
        // amber "provider unresponsive" chip.
        warnTiers:
          stallWarnSoftMs && stallWarnHardMs &&
          stallWarnSoftMs > 0 && stallWarnHardMs > 0
            ? {
                softMs: stallWarnSoftMs,
                hardMs: stallWarnHardMs,
                onIdleTier: async (tier, silentMs) => {
                  await emitChatEvent(writeSSE, {
                    type: "stream_warning",
                    tier,
                    silentMs,
                  });
                  if (currentRound) {
                    currentRound.stallWarnCount = (currentRound.stallWarnCount ?? 0) + 1;
                    if (!currentRound.firstStallTier) {
                      currentRound.firstStallTier = tier;
                    }
                  }
                },
              }
            : undefined,
        // Reset the round-level abort timer on every chunk so a slow-
        // but-active stream isn't killed by the separate round timeout.
        onChunkActivity: resetRoundTimer,
        metrics,
      },
    );
  } catch (readErr) {
    cancelArgDeltaFlush(); // ensure no orphan timer survives an error
    roundAbortCtrl.abort(readErr); // Actively close the fetch connection on any error
    foldMetricsIntoRound();
    const errorResult = await classifyAndReportStreamError(
      readErr, state, null, "", isRemote,
      logTag, conversationId, writeSSE,
    );
    if (errorResult) {
      return { hasToolCalls: false, assistantContent: "", roundUsage: null, streamDone: true, finishReason: errorResult };
    }
    throw readErr;
  }
  foldMetricsIntoRound();

  const finishReason = streamResult.hasToolCalls ? "tool_calls" as const : "stop" as const;
  return {
    hasToolCalls: streamResult.hasToolCalls,
    assistantContent: streamResult.content,
    roundUsage: streamResult.usage,
    streamDone: streamResult.streamDone,
    finishReason,
  };
}
