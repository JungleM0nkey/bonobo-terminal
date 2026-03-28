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

import {
  StreamInterceptor,
  SSELineBuffer,
} from "./streamInterceptor.js";
import { truncateContent } from "./contextManager.js";
import { executeTool } from "./toolExecutor.js";
import { needsApproval, getRiskTier } from "./toolRouter.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { llamaManager } from "./llamaManager.js";
import {
  recordTTFT,
  recordToolCall,
} from "./telemetryCollector.js";
import type { RoundTelemetry, RequestTelemetry } from "./telemetryCollector.js";
import type { StuckDetector } from "./stuckDetector.js";
import type { ChatMessage } from "../types/index.js";

const log = createLogger("round-executor");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max characters for tool result content stored in message history. */
export const MAX_TOOL_RESULT_CHARS = 6000;

/** Higher limit for discovery/meta-tool results that list available tools. */
export const MAX_DISCOVERY_RESULT_CHARS = 16000;

/** After this many tool-calling rounds, inject a wrap-up nudge asking the
 *  model to stop gathering information and present its answer. */
export const WRAP_UP_NUDGE_ROUND = 6;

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
  /** Tool names invoked across rounds (for pruning). */
  usedToolNames: Set<string>;
  /** Stuck detector instance. */
  stuckDetector: StuckDetector;
  /** Current round number. */
  roundNumber: number;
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

  const interceptor = new StreamInterceptor();
  const reader = llmResponse.body.getReader();
  const decoder = new TextDecoder();
  const sseBuffer = new SSELineBuffer();
  let assistantContent = "";
  let hasToolCalls = false;
  let roundUsage: RoundResult["roundUsage"] = null;
  let streamDone = false;

  try {
    while (true) {
      let done: boolean;
      let value: Uint8Array | undefined;
      {
        let stallTimer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          stallTimer = setTimeout(
            () =>
              reject(
                new Error(
                  `LLM stream stalled -- no data received for ${stallTimeoutMs / 1000}s`,
                ),
              ),
            stallTimeoutMs,
          );
        });
        try {
          ({ done, value } = await Promise.race([reader.read(), timeout]));
        } finally {
          clearTimeout(stallTimer);
        }
      }

      // Get complete SSE data lines (buffering partial lines across chunks)
      const sseDataItems = done
        ? sseBuffer.flush()
        : sseBuffer.feed(decoder.decode(value, { stream: true }));

      for (const dataStr of sseDataItems) {
        if (state.streamClosed) {
          roundAbortCtrl.abort(new Error("Client disconnected"));
          break;
        }
        const result = interceptor.processChunk(dataStr);

        // Forward thinking deltas to the client
        if (result.thinkingDelta) {
          await writeSSE(
            JSON.stringify({
              type: "thinking",
              content: result.thinkingDelta,
            }),
          );
          if (state.streamClosed) break;
        }

        // Usage from each round's final chunk
        if (result.usage) {
          roundUsage = result.usage;
        }

        // Forward content deltas to the client immediately
        if (result.contentDelta) {
          // Record time-to-first-token on first content delta
          if (currentRound && currentRound.ttftMs === null) {
            recordTTFT(reqTelemetry, currentRound.startMs);
          }
          if (isLocalRequest) llamaManager.markChunkReceived();
          assistantContent += result.contentDelta;
          state.finalAssistantContent += result.contentDelta;
          state.totalContentChars += result.contentDelta.length;
          await writeSSE(
            JSON.stringify({
              type: "content",
              content: result.contentDelta,
            }),
          );
          if (state.streamClosed) break;
        }

        // Tool call complete -- execute tools
        if (result.isToolCallComplete) {
          hasToolCalls = true;
          const toolCalls = interceptor.flushToolCalls();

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
          if (state.streamClosed) break;

          // Append assistant message with tool calls (once)
          state.currentMessages.push({
            role: "assistant",
            content: assistantContent || null,
            tool_calls: toolCalls.map((t) => ({
              id: t.id,
              type: "function" as const,
              function: {
                name: t.name,
                arguments: JSON.stringify(t.arguments),
              },
            })),
          });

          // Pre-compute approval batch info before the tool loop
          const approvalRequired = toolCalls.filter((tc) =>
            needsApproval(tc.name, tc.arguments),
          );
          let approvalsSeen = 0;

          // Execute each tool call and append results (truncated to save tokens)
          for (const tc of toolCalls) {
            state.usedToolNames.add(tc.name);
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
              recordToolCall(currentRound, {
                id: tc.id,
                name: tc.name,
                riskTier: getRiskTier(tc.name, tc.arguments),
                approved: toolResult.status !== "denied",
                durationMs: Date.now() - toolStartMs,
                resultStatus: toolResult.status as "success" | "error" | "denied",
                resultLength: toolResult.content.length,
              });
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

          // --- Stuck detection ---
          processStuckDetection(
            toolCalls,
            state,
            logTag,
            toolCtx.conversationId,
          );

          // Wrap-up nudge: after N tool-calling rounds, tell the model to produce output
          if (state.roundNumber >= WRAP_UP_NUDGE_ROUND) {
            const stuckCheck = state.stuckDetector.isStuck();
            if (!stuckCheck.stuck) {
              log.warn(
                `${logTag} Round ${state.roundNumber} -- injecting wrap-up nudge`,
                toolCtx.conversationId,
              );
              state.currentMessages.push({
                role: "user",
                content:
                  "[System] You have used many tool rounds. Stop gathering information and present your answer now. " +
                  "Output any diagrams as inline mermaid code blocks in your response -- do not write files.",
              });
            }
          }

          // Reset for next round
          assistantContent = "";
        }

        if (result.isDone && !hasToolCalls) {
          // Defense-in-depth: rescue XML tool calls from content when a native-mode
          // model falls back to emitting XML text instead of structured tool_calls.
          const rescued = interceptor.rescueXmlToolCalls(assistantContent);
          if (rescued.length > 0) {
            log.info(`${logTag} Rescued ${rescued.length} XML tool call(s) from content stream`);
            // Inject rescued calls into interceptor and trigger dispatch
            for (let i = 0; i < rescued.length; i++) {
              const rc = rescued[i];
              interceptor.injectToolCall(i, rc.id, rc.name, rc.arguments);
            }
            result.isToolCallComplete = true;
            result.isDone = false;
            // Fall through to the isToolCallComplete handler above
            continue;
          }
          streamDone = true;
          break;
        }
      }

      if (streamDone || done) break;
    }
  } catch (readErr) {
    roundAbortCtrl.abort(readErr); // Actively close the fetch connection on any error
    const errorResult = await classifyAndReportStreamError(
      readErr, state, roundUsage, assistantContent, isRemote,
      logTag, toolCtx.conversationId, writeSSE,
    );
    if (errorResult) {
      // Stall / timeout / abort -- SSE error already sent, caller should finalize
      return { hasToolCalls: false, assistantContent, roundUsage, streamDone: true, finishReason: errorResult };
    }
    // Unknown error -- re-throw so the caller's outer catch handles it
    throw readErr;
  } finally {
    reader.releaseLock();
  }

  const finishReason = hasToolCalls ? "tool_calls" as const : "stop" as const;
  return { hasToolCalls, assistantContent, roundUsage, streamDone, finishReason };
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
      (content === "[exit code: 0]" && content.length < 20)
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
