/**
 * roundExecutor.ts
 *
 * Executes a single LLM streaming round: reads SSE chunks, forwards content
 * and thinking deltas, detects tool calls, executes tools with approval,
 * and manages stuck detection.
 *
 * Extracted from chatOrchestrator.ts to isolate per-round execution logic
 * into a focused, testable module.
 */

import { truncateContent } from "./contextManager.js";
import { executeTool } from "../tools/toolExecutor.js";
import { needsApproval, getRiskTier } from "../tools/toolRouter.js";
import { readLLMStream } from "./streamReader.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { llamaManager } from "../llama/llamaManager.js";
import { LIMITS } from "../../config/limits.js";
import { getSessionState } from "../sessionState.js";
import {
  recordTTFT,
  recordToolCall,
} from "../telemetryCollector.js";
import type { RoundTelemetry, RequestTelemetry } from "../telemetryCollector.js";
import type { StuckDetector } from "./stuckDetector.js";
import type { ChatMessage, ToolCall } from "../../types/index.js";

const log = createLogger("round-executor");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max characters for tool result content stored in message history. */
export const MAX_TOOL_RESULT_CHARS = LIMITS.maxToolResultChars;

/** Higher limit for discovery/meta-tool results that list available tools. */
export const MAX_DISCOVERY_RESULT_CHARS = LIMITS.maxDiscoveryResultChars;

/** After this many tool-calling rounds, inject a wrap-up nudge asking the
 *  model to stop gathering information and present its answer. */
export const WRAP_UP_NUDGE_ROUND = LIMITS.wrapUpNudgeRound;

/** Tool names whose results should use the higher discovery limit. */
export const DISCOVERY_TOOLS = new Set([
  "discover_tools",
  "find_tool",
  "run_code",
  "mcp_airis_airis_find",
  "mcp_airis_airis_schema",
  "mcp_airis_airis_exec",
]);

/** Check if an exec_command invocation is a CLI discovery command (ocli/mcp2cli). */
export function isCliDiscoveryCommand(command?: string): boolean {
  if (!command) return false;
  return (
    /^\s*ocli\s+commands(\s|$)/.test(command) ||
    /^\s*ocli\s+\w+\s+--help\s*$/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--transport\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+[a-zA-Z0-9_-]+\s+--help\s*$/.test(command)
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Mutable state shared across rounds in the orchestration loop. */
export interface RoundState {
  /** Current message history (mutated by tool results). */
  currentMessages: ChatMessage[];
  /** Whether the SSE stream has been closed. */
  streamClosed: boolean;
  /** Whether this round follows a tool execution. */
  isFollowUpRound: boolean;
  /** Track content length for usage estimation fallback. */
  totalContentChars: number;
  /** Accumulated assistant content for post-hoc memory extraction. */
  finalAssistantContent: string;
  /** Accumulated thinking/reasoning text (for content rescue on empty responses). */
  accumulatedThinking: string;
  /** Tool names invoked across rounds (for pruning). */
  usedToolNames: Set<string>;
  /** Stuck detector instance. */
  stuckDetector: StuckDetector;
  /** Current round number. */
  roundNumber: number;
  /** Consecutive web_scrape failures in this request (for warning injection). */
  scrapeFailures: number;
  /** Whether the scrape-unavailable warning has already been injected. */
  scrapeWarningInjected: boolean;
  /** Tracks tool calls that failed in this request, keyed by "name:argHash".
   *  Used to short-circuit duplicate calls with the same arguments. */
  failedToolCallKeys: Set<string>;
}

/** Context needed for tool execution within a round. */
export interface RoundToolContext {
  conversationId: string;
  uploadedImagePath?: string;
}

/** Contextual parameters for a single streaming round.
 *  Groups request-scoped values that stay constant across the round. */
export interface RoundContext {
  conversationId: string;
  logTag: string;
  uploadedImagePath?: string;
  isLocalRequest: boolean;
  isRemote: boolean;
  stallTimeoutMs: number;
  /** Reset the round timeout countdown. Called when a long-running tool
   *  sends a progress heartbeat to prove it's still alive. */
  resetRoundTimer?: () => void;
  /** True when the chat template prepends `<think>` and --reasoning-format
   *  is not set. The interceptor starts in thinking mode. */
  thinkInTemplate?: boolean;
}

/** Result of processing one streaming round. */
export interface RoundResult {
  /** Whether tool calls were made (loop should continue). */
  hasToolCalls: boolean;
  /** Content accumulated in this round. */
  assistantContent: string;
  /** Usage stats reported by the LLM for this round. */
  roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  /** Whether the stream ended with [DONE] and the orchestrator should return. */
  streamDone: boolean;
  /** Telemetry finish reason for this round.
   *  - "stop": normal completion (model finished, [DONE] received)
   *  - "tool_calls": round ended with tool calls (will continue)
   *  - "error": no-body or handled stream error (stall/abort)
   *  - "stalled": stream stall timeout
   *  - "timeout": round timeout exceeded
   */
  finishReason: "stop" | "tool_calls" | "error" | "stalled" | "timeout";
}

// ---------------------------------------------------------------------------
// Round execution
// ---------------------------------------------------------------------------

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
  state: RoundState,
  context: RoundContext,
  roundAbortCtrl: AbortController,
  reqTelemetry: RequestTelemetry,
  currentRound: RoundTelemetry | null,
  writeSSE: (data: string) => Promise<void>,
): Promise<RoundResult> {
  const {
    conversationId,
    logTag,
    uploadedImagePath,
    isLocalRequest,
    isRemote,
    stallTimeoutMs,
  } = context;

  const toolCtx: RoundToolContext = { conversationId, uploadedImagePath };

  if (!llmResponse.body) {
    await writeSSE(
      JSON.stringify({
        type: "error",
        error: "No response body from LLM",
      }),
    );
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
      await writeSSE(
        JSON.stringify({
          type: "tool_call_delta",
          tool_call_id: id,
          name: p.name,
          arg: p.argName,
          partial: p.partial,
        }),
      );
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

  // --- Read the SSE stream via the extracted reader ---
  let streamResult;
  try {
    streamResult = await readLLMStream(
      llmResponse.body as ReadableStream,
      stallTimeoutMs,
      {
        onContentDelta: async (delta) => {
          state.finalAssistantContent += delta;
          state.totalContentChars += delta.length;
          await writeSSE(
            JSON.stringify({ type: "content", content: delta }),
          );
        },
        onThinkingDelta: async (delta) => {
          state.accumulatedThinking += delta;
          await writeSSE(
            JSON.stringify({ type: "thinking", content: delta }),
          );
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
            state.finalAssistantContent = state.finalAssistantContent.slice(0, -rollbackLen);
            state.totalContentChars = Math.max(0, state.totalContentChars - rollbackLen);
            await writeSSE(
              JSON.stringify({ type: "content_rollback", chars: rollbackLen }),
            );
          }

          // Notify frontend about tool calls
          await writeSSE(
            JSON.stringify({
              type: "tool_calls",
              calls: toolCalls.map((t) => ({
                id: t.id,
                name: t.name,
                arguments: t.arguments,
              })),
            }),
          );
          if (state.streamClosed) return false;

          // Append assistant message with tool calls (once)
          state.currentMessages.push({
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
            currentRound, writeSSE,
          );

          // Inject scraping-unavailable warning after 3+ consecutive failures.
          // Prevents the model from fabricating answers from search snippets.
          if (state.scrapeFailures >= 3 && !state.scrapeWarningInjected) {
            state.scrapeWarningInjected = true;
            // Set session-level flag so save_memory can tag unverified content
            getSessionState(conversationId).setScrapingDegraded(true);
            state.currentMessages.push({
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
          if (state.roundNumber >= WRAP_UP_NUDGE_ROUND) {
            const stuckCheck = state.stuckDetector.isStuck();
            if (!stuckCheck.stuck) {
              log.warn(
                `${logTag} Round ${state.roundNumber} -- injecting wrap-up nudge`,
                conversationId,
              );
              state.currentMessages.push({
                role: "user",
                content:
                  "[System] You have used many tool rounds. Stop gathering information and present your answer now. " +
                  "Output any diagrams as inline mermaid code blocks in your response -- do not write files.",
              });
            }
          }

          return !state.streamClosed;
        },
        onStreamDone: async (assistantContent, interceptor) => {
          const rescued = interceptor.rescueXmlToolCalls(assistantContent);
          if (rescued.length > 0) {
            log.info(`${logTag} Rescued ${rescued.length} XML tool call(s) from content stream`);
          }
          return rescued;
        },
        isStreamClosed: () => state.streamClosed,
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
      { startInThinking: context.thinkInTemplate },
    );
  } catch (readErr) {
    cancelArgDeltaFlush(); // ensure no orphan timer survives an error
    roundAbortCtrl.abort(readErr); // Actively close the fetch connection on any error
    const errorResult = await classifyAndReportStreamError(
      readErr, state, null, "", isRemote,
      logTag, conversationId, writeSSE,
    );
    if (errorResult) {
      return { hasToolCalls: false, assistantContent: "", roundUsage: null, streamDone: true, finishReason: errorResult };
    }
    throw readErr;
  }

  const finishReason = streamResult.hasToolCalls ? "tool_calls" as const : "stop" as const;
  return {
    hasToolCalls: streamResult.hasToolCalls,
    assistantContent: streamResult.content,
    roundUsage: streamResult.usage,
    streamDone: streamResult.streamDone,
    finishReason,
  };
}

// ---------------------------------------------------------------------------
// Tool batch execution
// ---------------------------------------------------------------------------

/**
 * Execute a batch of tool calls, recording results in message history and
 * sending SSE progress events. Extracted from the inline tool-call handler
 * to keep `executeRound` readable.
 */
async function executeToolBatch(
  toolCalls: ToolCall[],
  state: RoundState,
  toolCtx: RoundToolContext,
  context: RoundContext,
  roundAbortCtrl: AbortController,
  currentRound: RoundTelemetry | null,
  writeSSE: (data: string) => Promise<void>,
): Promise<void> {
  const { isLocalRequest } = context;

  // Pre-compute approval batch info before the tool loop
  const approvalRequired = toolCalls.filter((tc) =>
    needsApproval(tc.name, tc.arguments),
  );
  let approvalsSeen = 0;

  for (const tc of toolCalls) {
    state.usedToolNames.add(tc.name);

    // Duplicate failed call detection: if the same tool+args already failed in
    // this request, short-circuit with an error instead of retrying.
    const callKey = `${tc.name}:${JSON.stringify(tc.arguments)}`;
    if (state.failedToolCallKeys.has(callKey)) {
      state.currentMessages.push({
        role: "tool",
        content: `Error: This exact ${tc.name} call already failed earlier in this request. Try a different approach or different arguments.`,
        tool_call_id: tc.id,
      });
      await writeSSE(
        JSON.stringify({
          type: "tool_result",
          tool_call_id: tc.id,
          result: { content: "Duplicate failed call — skipped", status: "error" },
        }),
      );
      continue;
    }

    // Notify frontend that tool execution is starting
    await writeSSE(
      JSON.stringify({
        type: "tool_executing",
        tool_call_id: tc.id,
        name: tc.name,
      }),
    );

    const toolStartMs = Date.now();
    const isApprovalTool = approvalRequired.includes(tc);
    if (isApprovalTool) approvalsSeen++;
    const toolResult = await executeTool(
      toolCtx.conversationId,
      tc,
      isApprovalTool
        ? { index: approvalsSeen, total: approvalRequired.length }
        : undefined,
      {
        onProgress: (status: string) => {
          // Reset round timeout — the tool is alive and making progress
          context.resetRoundTimer?.();
          writeSSE(
            JSON.stringify({
              type: "tool_executing",
              tool_call_id: tc.id,
              name: tc.name,
              status,
            }),
          ).catch(() => {});
        },
        signal: roundAbortCtrl.signal,
        uploadedImagePath: toolCtx.uploadedImagePath,
      },
    );
    // Tool completion counts as inference progress -- reset stall detector
    if (isLocalRequest) llamaManager.markChunkReceived();

    // Record tool call telemetry
    if (currentRound) {
      const status = toolResult.status as "success" | "error" | "denied";
      recordToolCall(currentRound, {
        id: tc.id,
        name: tc.name,
        riskTier: getRiskTier(tc.name, tc.arguments),
        approved: status !== "denied",
        durationMs: Date.now() - toolStartMs,
        resultStatus: status,
        resultLength: toolResult.content.length,
        arguments: tc.arguments,
        errorMessage: status === "error" ? toolResult.content.slice(0, 200) : undefined,
      });
    }

    // Track failed calls for duplicate detection
    if (toolResult.status === "error") {
      state.failedToolCallKeys.add(callKey);
    }

    const isDiscovery =
      DISCOVERY_TOOLS.has(tc.name) ||
      (tc.name === "exec_command" &&
        isCliDiscoveryCommand(tc.arguments?.command as string));
    const charLimit = isDiscovery
      ? MAX_DISCOVERY_RESULT_CHARS
      : MAX_TOOL_RESULT_CHARS;
    state.currentMessages.push({
      role: "tool",
      content: truncateContent(toolResult.content, charLimit),
      tool_call_id: tc.id,
    });

    // Track consecutive web_scrape failures for warning injection
    if (tc.name === "web_scrape") {
      if (toolResult.status === "error") {
        state.scrapeFailures++;
      } else {
        state.scrapeFailures = 0; // Reset — only consecutive failures trigger warning
      }
    }

    // Notify frontend of tool result
    await writeSSE(
      JSON.stringify({
        type: "tool_result",
        tool_call_id: tc.id,
        result: toolResult,
      }),
    );
    if (state.streamClosed) break;
  }
}

// ---------------------------------------------------------------------------
// Stuck detection
// ---------------------------------------------------------------------------

/** Analyze tool calls and update stuck detection state. */
function processStuckDetection(
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
  state: RoundState,
  logTag: string,
  conversationId: string,
): void {
  // Detect when the model loops on read_terminal or repeatedly fails
  const allReadTerminal = toolCalls.every((tc) => tc.name === "read_terminal");
  const allErrors = toolCalls.every((tc) => {
    const result = state.currentMessages.findLast(
      (m: { tool_call_id?: string }) => m.tool_call_id === tc.id,
    );
    const content = typeof result?.content === "string" ? result.content : "";
    return (
      content.startsWith("[stderr]") ||
      (content.startsWith("[exit code:") && content.length < 25)
    );
  });

  // Record tool calls and errors into the StuckDetector
  if (allReadTerminal) {
    state.stuckDetector.recordToolCall({ name: "read_terminal" });
  } else {
    const firstNonRT = toolCalls.find((tc) => tc.name !== "read_terminal");
    if (firstNonRT) state.stuckDetector.recordToolCall({ name: firstNonRT.name });
  }
  if (allErrors) {
    state.stuckDetector.recordError();
  } else {
    state.stuckDetector.clearErrors();
  }

  // Break out if stuck
  const stuckCheck = state.stuckDetector.isStuck();
  if (stuckCheck.stuck) {
    log.warn(
      `${logTag} Stuck detection: ${stuckCheck.reason} -- injecting hint (round ${state.roundNumber})`,
      conversationId,
    );
    state.currentMessages.push({
      role: "user",
      content:
        "[System] You appear to be stuck in a loop. Stop retrying and present what you have. " +
        "If a command keeps failing, explain the issue to the user instead of retrying.",
    });
  }
}

// ---------------------------------------------------------------------------
// Stream error handling
// ---------------------------------------------------------------------------

/**
 * Classify a stream read error and report it via SSE if it is a known
 * recoverable category (stall, timeout, or stream abort).
 *
 * Returns a finish reason string if the error was fully handled (SSE
 * messages sent, caller should treat the round as done). Returns `null`
 * for unknown errors that should be re-thrown to the outer catch.
 */
async function classifyAndReportStreamError(
  readErr: unknown,
  state: RoundState,
  roundUsage: RoundResult["roundUsage"],
  assistantContent: string,
  isRemote: boolean,
  logTag: string,
  conversationId: string,
  writeSSE: (data: string) => Promise<void>,
): Promise<RoundResult["finishReason"] | null> {
  const msg = getErrorMessage(readErr);
  const isStall = msg.includes("stalled");
  const isTimeout =
    readErr instanceof DOMException && readErr.name === "TimeoutError";
  const isStreamAbort =
    msg.includes("aborted") ||
    msg.includes("terminated") ||
    msg.includes("network error") ||
    msg.includes("connection closed") ||
    (readErr instanceof DOMException && readErr.name === "AbortError");

  if (isStall || isTimeout) {
    const reason = isTimeout ? "Round exceeded 120s time limit" : msg;
    log.error(`${logTag} ${reason}`, conversationId);
    await writeSSE(
      JSON.stringify({
        type: "error",
        error:
          "The model stopped responding. Try again or restart the model from Settings.",
      }),
    );
    await writeSSE("[DONE]");
    return isTimeout ? "timeout" : "stalled";
  }

  if (isStreamAbort) {
    const source = isRemote ? "Remote API" : "Local model";
    const hint = isRemote
      ? "The provider may be overloaded -- try again or switch to a local model."
      : "The model server connection was interrupted -- try sending your message again.";
    log.error(
      `${logTag} ${source} stream aborted in round ${state.roundNumber}: ${msg}`,
      conversationId,
    );
    await writeSSE(
      JSON.stringify({
        type: "error",
        error: `${source} connection dropped. ${hint}`,
      }),
    );
    await writeSSE("[DONE]");
    return "error";
  }

  // Unknown error -- log diagnostic info but let the caller re-throw
  log.error(
    `${logTag} Stream read error in round ${state.roundNumber}: ${msg} | contentChars=${assistantContent.length} | roundUsage=${roundUsage ? `${roundUsage.prompt_tokens}p/${roundUsage.completion_tokens}c` : "none"}`,
    conversationId,
  );
  return null;
}
