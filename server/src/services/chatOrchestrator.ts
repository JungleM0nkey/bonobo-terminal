/**
 * chatOrchestrator.ts
 *
 * Extracts the shared streaming/tool-calling loop from the /chat and /chat/upload
 * route handlers into a single reusable function.  Both routes call
 * `orchestrateChat()` after they have finished request parsing and validation.
 */

import { streamChatCompletion, LLMError } from "./llmService.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import type { ToolSelectionMeta } from "./toolRouter.js";
import { needsApproval } from "./toolRouter.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import {
  StreamInterceptor,
  SSELineBuffer,
} from "./streamInterceptor.js";
import { executeTool } from "./toolExecutor.js";
import {
  truncateContent,
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "./llamaManager.js";
import { getCliToolContext, shouldInjectCliContext } from "./cliToolLayer.js";
import type { ModelPreset } from "../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../types/index.js";
import {
  startRequest,
  startRound,
  endRound,
  endRequest,
  recordTTFT,
  recordTrim,
  recordToolCall,
} from "./telemetryCollector.js";
import type { RoundTelemetry } from "./telemetryCollector.js";
import { StuckDetector } from "./stuckDetector.js";
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded } from "./conversationCompactor.js";
import {
  isConnectionError,
  finalizeStream,
  waitForModelReady,
  SWAP_WAIT_TIMEOUT_MS,
  type SamplingParams,
} from "./orchestrationPrep.js";

const log = createLogger("orchestrator");

// Re-export prepareOrchestration and related types/functions so that
// existing consumers (e.g. chat.ts) can keep importing from this module.
export {
  prepareOrchestration,
  getActivePreset,
  type PreOrchestrationParams,
  type PreOrchestrationResult,
  type SamplingParams,
} from "./orchestrationPrep.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max characters for tool result content stored in message history. */
const MAX_TOOL_RESULT_CHARS = 6000;

/** Higher limit for discovery/meta-tool results that list available tools. */
const MAX_DISCOVERY_RESULT_CHARS = 16000;

/** Tool names whose results should use the higher discovery limit. */
const DISCOVERY_TOOLS = new Set([
  "discover_tools",
  "mcp_airis_airis_find",
  "mcp_airis_airis_schema",
  "mcp_airis_airis_exec",
]);

/** Check if an exec_command invocation is a CLI discovery command (ocli/mcp2cli). */
function isCliDiscoveryCommand(command?: string): boolean {
  if (!command) return false;
  return (
    /^\s*ocli\s+commands(\s|$)/.test(command) ||
    /^\s*ocli\s+\w+\s+--help\s*$/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--transport\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+[a-zA-Z0-9_-]+\s+--help\s*$/.test(command)
  );
}

/** Max completion tokens requested from the LLM. */
const MAX_COMPLETION_TOKENS = 2048;

/** Stall timeout: abort if no SSE chunk received within this window (local models only). */
const LOCAL_STALL_TIMEOUT_MS = 60_000;

/** Stall timeout for remote APIs — longer since remote models may be slow but shouldn't hang forever. */
const REMOTE_STALL_TIMEOUT_MS = 120_000;

/** Overall round timeout: abort if a single LLM round exceeds this duration (local models only).
 *  Catches cases where the model keeps sending data (e.g. thinking tokens) but never finishes. */
const LOCAL_ROUND_TIMEOUT_MS = 120_000;

/** Overall round timeout for remote APIs. */
const REMOTE_ROUND_TIMEOUT_MS = 300_000;

// Helpers extracted to orchestrationPrep.ts:
// isConnectionError, estimateFallbackUsage, finalizeStream, waitForModelReady,
// getActivePreset, useNativeToolCalling, resolveRemoteConfig

// ---------------------------------------------------------------------------
// Orchestration interface & main function
// ---------------------------------------------------------------------------

/** Everything the orchestrator needs from the route handler. */
export interface ChatOrchestrationParams {
  /** Pre-assembled messages array (system + history + user). */
  messages: ChatMessage[];
  /** Conversation / session identifier. */
  conversationId: string;
  /** The raw user message text (used for tool selection, trimming query, etc.). */
  userMessage: string;
  /** Hono SSE stream's writeSSE helper -- the orchestrator writes all events through this. */
  writeSSE: (data: string) => Promise<void>;
  /** Selected tools for this request. */
  tools: ToolDefinition[];
  /** Resolved model preset (local or remote), or null. */
  preset: ModelPreset | null;
  /** Remote provider config, or undefined for local models. */
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  /** Whether native (OpenAI-style) tool calling is enabled. */
  nativeTools: boolean;
  /** Sampling parameters from the request. */
  samplingParams: SamplingParams;
  /** Model identifier override (from request body). */
  model?: string;
  /** Session working directory. */
  cwd: string;
  /** Serialised session state string (or undefined). */
  sessionState?: string;
  /** Repository map string (or undefined). */
  repomap?: string;
  /** SSH context string (or undefined). */
  sshContext?: string;
  /** Terminal context string (or undefined). */
  terminalContext?: string;
  /** Memory context from MindBase (or undefined). */
  memoryContext?: string;
  /** Log prefix for console messages, e.g. "[chat]" or "[chat/upload]". */
  logTag: string;
  /** Tool selection metadata for telemetry. */
  toolSelectionMeta?: ToolSelectionMeta;
  /** Length of CLI tool context injected into system prompt (0 when gated out). */
  cliToolContextLength?: number;
}

/**
 * Run the multi-round streaming + tool-calling loop.
 *
 * This is the core of both `/chat` and `/chat/upload` handlers, extracted
 * so the route files only deal with request parsing / validation.
 *
 * The function writes SSE events directly via `params.writeSSE` and returns
 * when the stream is complete (either the LLM finished, max rounds hit, or
 * the client disconnected).
 */
export async function orchestrateChat(params: ChatOrchestrationParams): Promise<void> {
  const {
    conversationId,
    userMessage,
    writeSSE: rawWriteSSE,
    tools,
    preset,
    remoteConfig,
    nativeTools,
    samplingParams,
    model,
    cwd,
    sessionState,
    repomap,
    sshContext,
    terminalContext,
    memoryContext,
    logTag,
    toolSelectionMeta,
    cliToolContextLength,
  } = params;

  const softBudget = (preset && !preset.remote)
    ? (preset.softContextBudget ?? Math.floor(preset.contextSize / 2))
    : 0;

  let currentMessages = [...params.messages];
  let maxRounds = 10; // prevent infinite loops
  let streamClosed = false;
  const isLocalRequest = !remoteConfig;
  const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let totalContentChars = 0; // Track content length for usage estimation fallback
  let isFollowUpRound = false; // Track if we're in a post-tool-execution round
  let nudgeRetried = false; // Limit empty-response retry to exactly one attempt
  const usedToolNames = new Set<string>(); // Track tools invoked across rounds for pruning
  let finalAssistantContent = ""; // Accumulated for post-hoc memory extraction
  const stuckDetector = new StuckDetector();

  // --- Telemetry ---
  const reqTelemetry = startRequest(conversationId, {
    presetId: preset?.id ?? "unknown",
    presetLabel: preset?.label ?? "unknown",
    remote: !!remoteConfig,
    nativeToolCalling: nativeTools,
    modelId: remoteConfig?.modelId ?? model ?? "local",
    systemPromptLength: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.length : 0,
    cliToolContextLength: cliToolContextLength ?? 0,
    toolsSelected: tools.map((t) => t.name),
    toolTriggersFired: toolSelectionMeta?.triggersFired ?? [],
    mcpToolsCount: toolSelectionMeta?.mcpToolsCount ?? 0,
    toolCap: toolSelectionMeta?.toolCap ?? 16,
  });
  let roundNumber = 0;
  let currentRound: RoundTelemetry | null = null;

  const writeSSE = async (data: string) => {
    if (streamClosed) return;
    try {
      await rawWriteSSE(data);
    } catch (err) {
      log.warn(`${logTag} SSE write failed, closing stream: ${getErrorMessage(err)}`, conversationId);
      streamClosed = true;
    }
  };

  // Notify frontend which tools are active for this request
  await writeSSE(
    JSON.stringify({
      type: "tools",
      names: tools.map((t) => t.name),
    }),
  );
  if (streamClosed) return;

  // Track in-flight requests for frozen process detection (local models only)
  if (isLocalRequest) llamaManager.markRequestStart();
  let roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
  try {

  while (maxRounds-- > 0 && !streamClosed) {
    roundNumber++;
    currentRound = startRound(reqTelemetry, roundNumber);

    // Compute effective max tokens -- follow-up rounds after tool execution get more
    // room so the model can think AND produce a visible answer.
    const effectiveMaxTokens = isFollowUpRound ? 4096 : MAX_COMPLETION_TOKENS;

    // --- Layers 1 + 2: progressive compression before trim ---
    const roundStartIndex = currentMessages.length;
    let toolResultsAged = 0;
    let compactionFired = false;
    if (isLocalRequest) {
      const compressedBefore = currentMessages.filter(m =>
        m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
      ).length;
      llamaManager.setCompactionMode(true);
      try {
        currentMessages = await ageToolResults(currentMessages, roundStartIndex);
        toolResultsAged = currentMessages.filter(m =>
          m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
        ).length - compressedBefore;
        if (softBudget > 0) {
          const beforeCompact = currentMessages;
          currentMessages = await compactIfNeeded(currentMessages, softBudget);
          compactionFired = currentMessages !== beforeCompact;
        }
      } catch (compactErr) {
        log.warn(`compaction failed, proceeding without: ${getErrorMessage(compactErr)}`, conversationId);
      } finally {
        llamaManager.setCompactionMode(false);
        // Compaction counts as progress — prevent stall detector false positives
        // when summarizer timeouts consume 15-30s between rounds.
        llamaManager.markChunkReceived();
      }
    }

    // Smart trim: embedding-based relevance scoring + optional summarization.
    // Falls back to basic oldest-first trimming if melmbox is unreachable.
    // Use the effective max tokens so the prompt budget matches what we actually request.
    try {
      const budget = computePromptBudget(
        preset?.contextSize ?? 8192,
        effectiveMaxTokens,
      );
      const tokensBefore = estimateMessagesTokens(currentMessages);
      const msgCountBefore = currentMessages.length;
      currentMessages = await smartTrimMessages(currentMessages, budget, userMessage);
      const tokensAfter = estimateMessagesTokens(currentMessages);
      const msgCountAfter = currentMessages.length;

      if (roundNumber === 1) {
        recordTrim(reqTelemetry, {
          method: tokensBefore > budget ? "smart" : "none",
          tokensBefore,
          tokensAfter,
          budget,
          messagesTotal: msgCountBefore,
          messagesKept: msgCountAfter,
          messagesDropped: msgCountBefore - msgCountAfter,
          summarizationUsed: false,
          toolResultsAged,
          compactionFired,
        });
      }
    } catch (trimErr) {
      log.warn(
        `smartTrim failed, falling back to basic trimming: ${getErrorMessage(trimErr)}`,
        conversationId,
      );
      // Fall back to basic oldest-first trimming instead of using untrimmed messages
      const budget = computePromptBudget(preset?.contextSize ?? 8192, effectiveMaxTokens);
      currentMessages = trimMessages(currentMessages, budget);
    }

    // On follow-up rounds, prune tools to only those already used + core
    // to reduce prompt overhead for the 9B model.
    const roundTools = isFollowUpRound && usedToolNames.size > 0
      ? tools.filter((t, i) => i < 8 || usedToolNames.has(t.name))
      : tools;

    let llmResponse: Response;
    const disableThinking = !!(isFollowUpRound && !remoteConfig);
    // AbortController for this round — used to actively close fetch on timeout, user disconnect, or error
    const roundAbortCtrl = new AbortController();
    const roundTimeoutMs = remoteConfig ? REMOTE_ROUND_TIMEOUT_MS : LOCAL_ROUND_TIMEOUT_MS;
    const roundTimer = setTimeout(() => roundAbortCtrl.abort(new Error("Round timeout")), roundTimeoutMs);
    roundAbortCtrl.signal.addEventListener("abort", () => clearTimeout(roundTimer), { once: true });

    if (!remoteConfig) {
      // Fast-fail: if the local model process has crashed between rounds, don't
      // send a request to a dead port and hang for 120s. Check process liveness.
      if (llamaManager.status !== "running") {
        const errMsg = `Model is ${llamaManager.status}${llamaManager.error ? `: ${llamaManager.error}` : ""} — cannot continue inference`;
        clearTimeout(roundTimer);
        throw new Error(errMsg);
      }
    }
    try {
      llmResponse = await streamChatCompletion({
        messages: currentMessages,
        model: remoteConfig?.modelId ?? model,
        tools: roundTools,
        nativeToolCalling: nativeTools,
        maxTokens: isFollowUpRound ? effectiveMaxTokens : undefined,
        disableThinking,
        baseUrl: remoteConfig?.baseUrl,
        authHeader: remoteConfig?.authHeader,
        signal: roundAbortCtrl.signal,
        ...samplingParams,
      });
    } catch (err) {
      // Auto-fallback: if remote failed with rate limit or 5xx and local is running
      if (
        remoteConfig &&
        err instanceof LLMError &&
        (err.isRateLimit || err.status >= 500) &&
        llamaManager.status === "running"
      ) {
        log.warn(
          `${logTag} Remote failed (${err.status}), falling back to local`,
          conversationId,
        );
        await writeSSE(
          JSON.stringify({
            type: "fallback",
            from: remoteConfig.modelId,
            reason: err.isRateLimit ? "rate_limit" : `error_${err.status}`,
            retryAfter: err.retryAfter,
          }),
        );
        const localNativeTools = await llamaManager.supportsNativeTools();
        // Rebuild system prompt for local model's tool calling mode
        const fallbackCliContext = shouldInjectCliContext(userMessage) ? getCliToolContext() : "";
        const fallbackPrompt = buildSystemPrompt({
          cwd,
          tools,
          sessionState,
          repomap,
          sshContext,
          terminalContext,
          model,
          nativeToolCalling: localNativeTools,
          memoryContext,
          cliToolContext: fallbackCliContext || undefined,
        });
        currentMessages[0] = { role: "system", content: fallbackPrompt };
        try {
          llmResponse = await streamChatCompletion({
            messages: currentMessages,
            model,
            tools,
            nativeToolCalling: localNativeTools,
            signal: roundAbortCtrl.signal,
            ...samplingParams,
          });
        } catch (localErr) {
          const rawLocalMsg = getErrorMessage(localErr);
          log.error(`${logTag} Local fallback also failed: ${rawLocalMsg}`, conversationId);
          const localMsg = isConnectionError(localErr, rawLocalMsg)
            ? "Local model also unavailable — the LLM server is not responding."
            : rawLocalMsg;
          await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
          await writeSSE("[DONE]");
          if (currentRound) endRound(currentRound, null, "error");
          endRequest(reqTelemetry);
          return;
        }
      } else {
        const rawMsg = getErrorMessage(err);
        log.error(`${logTag} LLM request failed: ${rawMsg}`, conversationId);

        // Connection error + auto-restart pending → wait for recovery and retry once
        if (isConnectionError(err, rawMsg) && llamaManager.autoRestartPending) {
          log.info(`${logTag} Connection failed but auto-restart pending — waiting for recovery`, conversationId);
          await writeSSE(JSON.stringify({ type: "content", content: "\n\n*Model crashed mid-response — waiting for auto-restart...*\n\n" }));
          const recovered = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
          if (recovered) {
            log.info(`${logTag} Model recovered after crash — retrying request`, conversationId);
            try {
              llmResponse = await streamChatCompletion({
                messages: currentMessages,
                model: remoteConfig?.modelId ?? model,
                tools: roundTools,
                nativeToolCalling: nativeTools,
                maxTokens: isFollowUpRound ? effectiveMaxTokens : undefined,
                disableThinking,
                baseUrl: remoteConfig?.baseUrl,
                authHeader: remoteConfig?.authHeader,
                signal: roundAbortCtrl.signal,
                ...samplingParams,
              });
              // Success — fall through to response body processing below
            } catch (retryErr) {
              const retryMsg = getErrorMessage(retryErr);
              log.error(`${logTag} Retry after auto-restart also failed: ${retryMsg}`, conversationId);
              await writeSSE(JSON.stringify({ type: "error", error: `Model restarted but request still failed: ${retryMsg}` }));
              await writeSSE("[DONE]");
              if (currentRound) endRound(currentRound, null, "error");
              endRequest(reqTelemetry);
              return;
            }
          } else {
            await writeSSE(JSON.stringify({ type: "error", error: "Model crashed and auto-restart failed. Try restarting from Settings." }));
            await writeSSE("[DONE]");
            if (currentRound) endRound(currentRound, null, "error");
            endRequest(reqTelemetry);
            return;
          }
        } else {
          // Non-recoverable: rate limit or other errors
          if (err instanceof LLMError && err.isRateLimit) {
            await writeSSE(
              JSON.stringify({
                type: "rate_limit",
                error: rawMsg,
                retryAfter: err.retryAfter,
              }),
            );
          } else {
            const userMsg = isConnectionError(err, rawMsg)
              ? `Model unavailable — the LLM server is not responding. Try switching presets with /model.`
              : rawMsg;
            await writeSSE(JSON.stringify({ type: "error", error: userMsg }));
          }
          await writeSSE("[DONE]");
          if (currentRound) endRound(currentRound, null, "error");
          endRequest(reqTelemetry);
          return;
        }
      }
    }

    if (!llmResponse.body) {
      await writeSSE(
        JSON.stringify({
          type: "error",
          error: "No response body from LLM",
        }),
      );
      await writeSSE("[DONE]");
      if (currentRound) endRound(currentRound, null, "error");
      endRequest(reqTelemetry);
      return;
    }

    const interceptor = new StreamInterceptor();
    const reader = llmResponse.body.getReader();
    const decoder = new TextDecoder();
    const sseBuffer = new SSELineBuffer();
    let assistantContent = "";
    let hasToolCalls = false;
    roundUsage = null;

    // Stall timeout: abort if no chunk received within the timeout window.
    // Remote APIs get a longer timeout but still need one to prevent permanent hangs.
    const stallTimeoutMs = remoteConfig ? REMOTE_STALL_TIMEOUT_MS : LOCAL_STALL_TIMEOUT_MS;

    try {
      while (true) {
        let done: boolean;
        let value: Uint8Array | undefined;
        {
          let stallTimer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error(`LLM stream stalled — no data received for ${stallTimeoutMs / 1000}s`)), stallTimeoutMs);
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
          if (streamClosed) {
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
            if (streamClosed) break;
          }

          // Usage from each round's final chunk (replace, not accumulate within a round;
          // llama-server reports cumulative usage in a single final chunk per round)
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
            finalAssistantContent += result.contentDelta;
            totalContentChars += result.contentDelta.length;
            await writeSSE(
              JSON.stringify({
                type: "content",
                content: result.contentDelta,
              }),
            );
            if (streamClosed) break;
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
            if (streamClosed) break;

            // Append assistant message with tool calls (once)
            currentMessages.push({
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
              needsApproval(tc.name, tc.arguments)
            );
            let approvalsSeen = 0;

            // Execute each tool call and append results (truncated to save tokens)
            for (const tc of toolCalls) {
              usedToolNames.add(tc.name);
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
                conversationId,
                tc,
                isApprovalTool ? { index: approvalsSeen, total: approvalRequired.length } : undefined,
                {
                  onProgress: (status: string) => {
                    writeSSE(JSON.stringify({
                      type: "tool_executing",
                      tool_call_id: tc.id,
                      name: tc.name,
                      status,
                    })).catch(() => {});
                  },
                  signal: roundAbortCtrl.signal,
                },
              );
              // Tool completion counts as inference progress — reset stall detector
              // so multi-tool rounds don't trigger false-positive "inference stuck" restarts.
              if (isLocalRequest) llamaManager.markChunkReceived();

              // Record tool call telemetry
              if (currentRound) {
                recordToolCall(currentRound, {
                  id: tc.id,
                  name: tc.name,
                  riskTier: "read", // default; actual risk is checked inside executeTool
                  approved: toolResult.status !== "denied",
                  durationMs: Date.now() - toolStartMs,
                  resultStatus: toolResult.status as "success" | "error" | "denied",
                  resultLength: toolResult.content.length,
                });
              }

              const isDiscovery = DISCOVERY_TOOLS.has(tc.name) ||
                (tc.name === "exec_command" && isCliDiscoveryCommand(tc.arguments?.command as string));
              const charLimit = isDiscovery
                ? MAX_DISCOVERY_RESULT_CHARS
                : MAX_TOOL_RESULT_CHARS;
              currentMessages.push({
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
              if (streamClosed) break;
            }

            // --- Stuck detection ---
            // Detect when the model loops on read_terminal or repeatedly fails
            const allReadTerminal = toolCalls.every((tc) => tc.name === "read_terminal");
            const allErrors = toolCalls.every((tc) => {
              const result = currentMessages.findLast((m: { tool_call_id?: string }) => m.tool_call_id === tc.id);
              const content = typeof result?.content === "string" ? result.content : "";
              return (
                content.startsWith("[stderr]") ||
                (content === "[exit code: 0]" && content.length < 20)
              );
            });

            // Record tool calls and errors into the StuckDetector
            if (allReadTerminal) {
              stuckDetector.recordToolCall({ name: "read_terminal" });
            } else {
              // Record the first non-read_terminal tool to reset the streak
              const firstNonRT = toolCalls.find((tc) => tc.name !== "read_terminal");
              if (firstNonRT) stuckDetector.recordToolCall({ name: firstNonRT.name });
            }
            if (allErrors) {
              stuckDetector.recordError();
            } else {
              stuckDetector.clearErrors();
            }

            // Break out if stuck
            const stuckCheck = stuckDetector.isStuck();
            if (stuckCheck.stuck) {
              log.warn(
                `${logTag} Stuck detection: ${stuckCheck.reason} — injecting hint (round ${roundNumber})`,
                conversationId,
              );
              currentMessages.push({
                role: "user",
                content:
                  "[System] You appear to be stuck in a loop. Stop retrying and present what you have. " +
                  "If a command keeps failing, explain the issue to the user instead of retrying.",
              });
            }

            // Wrap-up nudge: after 6 tool-calling rounds, tell the model to produce output
            if (roundNumber >= 6 && !stuckCheck.stuck) {
              log.warn(`${logTag} Round ${roundNumber} — injecting wrap-up nudge`, conversationId);
              currentMessages.push({
                role: "user",
                content:
                  "[System] You have used many tool rounds. Stop gathering information and present your answer now. " +
                  "Output any diagrams as inline mermaid code blocks in your response — do not write files.",
              });
            }

            // Reset for next round
            assistantContent = "";
          }

          if (result.isDone && !hasToolCalls) {
            if (roundUsage) {
              accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
              accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
              accumulatedUsage.total_tokens += roundUsage.total_tokens;
            }
            if (currentRound) endRound(currentRound, roundUsage, "stop");
            await finalizeStream({
              accumulatedUsage, totalContentChars, reqTelemetry, writeSSE,
              userMessage, finalAssistantContent, conversationId,
            });
            return;
          }
        }

        if (done) break;
      }
    } catch (readErr) {
      roundAbortCtrl.abort(readErr); // Actively close the fetch connection on any error
      const msg = getErrorMessage(readErr);
      const isStall = msg.includes("stalled");
      const isTimeout = readErr instanceof DOMException && readErr.name === "TimeoutError";
      if (isStall || isTimeout) {
        const reason = isTimeout ? "Round exceeded 120s time limit" : msg;
        log.error(`${logTag} ${reason}`, conversationId);
        await writeSSE(JSON.stringify({ type: "error", error: "The model stopped responding. Try again or restart the model from Settings." }));
        await writeSSE("[DONE]");
        if (currentRound) endRound(currentRound, roundUsage, isTimeout ? "timeout" : "stalled");
        endRequest(reqTelemetry);
        return;
      }
      // Log diagnostic info for non-stall stream errors before re-throwing
      log.error(
        `${logTag} Stream read error in round ${roundNumber}: ${msg} | contentChars=${assistantContent.length} | roundUsage=${roundUsage ? `${roundUsage.prompt_tokens}p/${roundUsage.completion_tokens}c` : "none"}`,
        conversationId,
      );
      if (currentRound) endRound(currentRound, roundUsage, "error");
      throw readErr; // Re-throw non-stall errors
    } finally {
      reader.releaseLock();
    }

    // Finalize this round's telemetry
    if (currentRound) {
      endRound(currentRound, roundUsage, hasToolCalls ? "tool_calls" : "stop");
    }

    // Merge this round's usage before continuing to next tool-call round
    if (roundUsage) {
      accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
      accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
      accumulatedUsage.total_tokens += roundUsage.total_tokens;
    }

    // If we had tool calls, continue the loop for the LLM to process results
    if (!hasToolCalls) {
      // If this was a follow-up round (after tool execution) and the model produced
      // no content (thinking exhaustion), retry exactly once with thinking disabled.
      // disableThinking is already set via isFollowUpRound, but the model may have
      // ignored it on the first attempt. A second attempt with a nudge is the fallback.
      if (isFollowUpRound && !assistantContent && maxRounds > 0 && !nudgeRetried) {
        nudgeRetried = true;
        log.warn(
          `${logTag} Follow-up round produced no content, retrying once`,
          conversationId,
        );
        // Don't push a system message -- disableThinking handles it at the template level.
        // Just let the while loop continue for one more attempt.
      } else {
        // Guard: if stream ended with zero content, notify the user
        if (totalContentChars === 0) {
          log.warn(
            `${logTag} Stream ended with zero content chars (model may have only emitted thinking tokens or returned empty)`,
            conversationId,
          );
          await writeSSE(
            JSON.stringify({
              type: "content",
              content:
                "*The model returned an empty response. This can happen when the model spends its entire token budget on reasoning without producing a final answer. Try rephrasing your question or switching to a different model.*",
            }),
          );
        }
        await finalizeStream({
          accumulatedUsage, totalContentChars, reqTelemetry, writeSSE,
          userMessage, finalAssistantContent, conversationId,
        });
        return;
      }
    }

    isFollowUpRound = true; // Next round is a follow-up after tool execution
    hasToolCalls = false;
  }

  // Max rounds exceeded
  await finalizeStream({
    accumulatedUsage, totalContentChars, reqTelemetry, writeSSE,
    userMessage, finalAssistantContent, conversationId,
  });

  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`${logTag} Unhandled orchestration error (round ${roundNumber}): ${msg}`, conversationId);
    if (streamClosed) {
      log.error(`${logTag} Cannot deliver error to client — stream already closed`, conversationId);
    }
    try {
      await writeSSE(JSON.stringify({ type: "error", error: msg }));
      await writeSSE("[DONE]");
    } catch { /* stream already closed */ }
    // Finalize round telemetry so it doesn't stay as "unknown"
    if (currentRound) endRound(currentRound, roundUsage, "error");
    endRequest(reqTelemetry);
  } finally {
    if (isLocalRequest) llamaManager.markRequestEnd();
  }
}

// prepareOrchestration and related types/interfaces have been extracted to
// orchestrationPrep.ts and are re-exported from the top of this file.

// For testing
export { isCliDiscoveryCommand as _isCliDiscoveryCommand };
