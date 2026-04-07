/**
 * chatOrchestrator.ts
 *
 * High-level multi-round streaming + tool-calling loop.  Both `/chat` and
 * `/chat/upload` route handlers call `orchestrateChat()` after request
 * parsing and validation.
 *
 * Per-round stream execution is delegated to roundExecutor.ts.
 * LLM fallback / retry logic is delegated to fallbackRouter.ts.
 * Pre-orchestration context assembly lives in orchestrationPrep.ts.
 */

import type { ToolSelectionMeta } from "./toolRouter.js";
import { ALWAYS_ON_TOOL_NAMES } from "./toolRouter.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import {
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "./llamaManager.js";
import { setCompactionMode } from "./compactionFlag.js";
import type { ModelPreset } from "../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../types/index.js";
import {
  startRequest,
  startRound,
  endRound,
  endRequest,
  recordTrim,
} from "./telemetryCollector.js";
import type { RoundTelemetry } from "./telemetryCollector.js";
import { StuckDetector } from "./stuckDetector.js";
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded } from "./conversationCompactor.js";
import {
  finalizeStream,
  type SamplingParams,
} from "./orchestrationPrep.js";

// Extracted modules
import {
  getStreamConfig,
  createRoundAbortController,
  attemptLLMRequest,
} from "./fallbackRouter.js";
import { executeRound } from "./roundExecutor.js";
import type { RoundState, RoundContext } from "./roundExecutor.js";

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
  /** Memory context from Qdrant (or undefined). */
  memoryContext?: string;
  /** Log prefix for console messages, e.g. "[chat]" or "[chat/upload]". */
  logTag: string;
  /** Tool selection metadata for telemetry. */
  toolSelectionMeta?: ToolSelectionMeta;
  /** Length of CLI tool context injected into system prompt (0 when gated out). */
  cliToolContextLength?: number;
  /** Path to a user-uploaded image file on disk (from /chat/upload). Tools can use this instead of extracting base64. */
  uploadedImagePath?: string;
  /** Task pattern IDs injected into the system prompt (for telemetry). */
  patternsInjected?: string[];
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
    uploadedImagePath,
  } = params;

  const softBudget = (preset && !preset.remote)
    ? (preset.softContextBudget ?? Math.floor(preset.contextSize / 2))
    : 0;

  let currentMessages = [...params.messages];
  let maxRounds = 10; // prevent infinite loops
  const isLocalRequest = !remoteConfig;
  const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let isFollowUpRound = false; // Track if we're in a post-tool-execution round
  let nudgeRetried = false; // Limit empty-response retry to exactly one attempt

  // Shared mutable state for the round executor
  const roundState: RoundState = {
    currentMessages,
    streamClosed: false,
    isFollowUpRound: false,
    totalContentChars: 0,
    finalAssistantContent: "",
    accumulatedThinking: "",
    usedToolNames: new Set<string>(),
    stuckDetector: new StuckDetector(),
    roundNumber: 0,
    scrapeFailures: 0,
    scrapeWarningInjected: false,
    failedToolCallKeys: new Set<string>(),
  };

  // --- Telemetry ---
  const reqTelemetry = startRequest(conversationId, {
    presetId: preset?.id ?? "unknown",
    presetLabel: preset?.label ?? "unknown",
    remote: !!remoteConfig,
    nativeToolCalling: nativeTools,
    modelId: remoteConfig?.modelId ?? model ?? "local",
    systemPromptLength: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.length : 0,
    systemPromptHead: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.slice(0, 2000) : undefined,
    cliToolContextLength: cliToolContextLength ?? 0,
    toolsSelected: tools.map((t) => t.name),
    toolTriggersFired: toolSelectionMeta?.triggersFired ?? [],
    patternsInjected: params.patternsInjected ?? [],
    mcpToolsCount: toolSelectionMeta?.mcpToolsCount ?? 0,
    discoverableCount: toolSelectionMeta?.discoverableCount ?? 0,
    toolCap: toolSelectionMeta?.toolCap ?? 16,
  });
  let roundNumber = 0;
  let currentRound: RoundTelemetry | null = null;

  const writeSSE = async (data: string) => {
    if (roundState.streamClosed) return;
    try {
      await rawWriteSSE(data);
    } catch (err) {
      log.warn(`${logTag} SSE write failed, closing stream: ${getErrorMessage(err)}`, conversationId);
      roundState.streamClosed = true;
    }
  };

  // Notify frontend which tools are active for this request
  await writeSSE(
    JSON.stringify({
      type: "tools",
      names: tools.map((t) => t.name),
    }),
  );
  if (roundState.streamClosed) return;

  // Track in-flight requests for frozen process detection (local models only)
  if (isLocalRequest) llamaManager.markRequestStart();
  let roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
  try {

  while (maxRounds-- > 0 && !roundState.streamClosed) {
    roundNumber++;
    roundState.roundNumber = roundNumber;
    roundState.currentMessages = currentMessages;
    roundState.isFollowUpRound = isFollowUpRound;
    currentRound = startRound(reqTelemetry, roundNumber);

    // --- Stream configuration for this round ---
    const streamConfig = getStreamConfig(remoteConfig, isFollowUpRound);

    // --- Layers 1 + 2: progressive compression before trim ---
    const roundStartIndex = currentMessages.length;
    let toolResultsAged = 0;
    let compactionFired = false;
    if (isLocalRequest) {
      const compressedBefore = currentMessages.filter(m =>
        m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
      ).length;
      setCompactionMode(true);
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
        setCompactionMode(false);
        // Compaction counts as progress -- prevent stall detector false positives
        // when summarizer timeouts consume 15-30s between rounds.
        llamaManager.markChunkReceived();
      }
    }

    // Smart trim: embedding-based relevance scoring + optional summarization.
    // Falls back to basic oldest-first trimming if melmbox is unreachable.
    try {
      const budget = computePromptBudget(
        preset?.contextSize ?? 8192,
        streamConfig.effectiveMaxTokens,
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
      const budget = computePromptBudget(preset?.contextSize ?? 8192, streamConfig.effectiveMaxTokens);
      currentMessages = trimMessages(currentMessages, budget);
    }

    // On follow-up rounds, prune tools to only those already used + core
    // to reduce prompt overhead for the 9B model.
    const roundTools = isFollowUpRound && roundState.usedToolNames.size > 0
      ? tools.filter((t) => ALWAYS_ON_TOOL_NAMES.has(t.name) || roundState.usedToolNames.has(t.name))
      : tools;

    const disableThinking = !!(isFollowUpRound && !remoteConfig);

    // --- AbortController for this round ---
    const { controller: roundAbortCtrl, clearTimer: clearRoundTimer, resetTimer: resetRoundTimer } =
      createRoundAbortController(streamConfig.roundTimeoutMs);

    // --- Attempt LLM request (with fallback/retry) ---
    const llmResult = await attemptLLMRequest(
      {
        messages: currentMessages,
        tools: roundTools,
        nativeTools,
        samplingParams,
        model,
        remoteConfig,
        isFollowUpRound,
        disableThinking,
        signal: roundAbortCtrl.signal,
        presetMaxTokens: preset?.maxTokens,
      },
      {
        cwd,
        tools,
        sessionState,
        repomap,
        sshContext,
        terminalContext,
        model,
        memoryContext,
        userMessage,
        uploadedImagePath,
      },
      writeSSE,
      logTag,
      conversationId,
    );

    if (!llmResult.ok) {
      // Error was already reported to client via SSE
      clearRoundTimer();
      if (currentRound) endRound(currentRound, null, "error");
      endRequest(reqTelemetry);
      return;
    }

    // --- Execute the streaming round ---
    // Update roundState.currentMessages in case fallback modified messages[0]
    roundState.currentMessages = currentMessages;

    const roundContext: RoundContext = {
      conversationId,
      logTag,
      uploadedImagePath: params.uploadedImagePath,
      isLocalRequest,
      isRemote: !!remoteConfig,
      stallTimeoutMs: streamConfig.stallTimeoutMs,
      resetRoundTimer,
      thinkInTemplate: preset?.thinkInTemplate,
    };

    let result: Awaited<ReturnType<typeof executeRound>>;
    try {
      result = await executeRound(
        llmResult.response,
        roundState,
        roundContext,
        roundAbortCtrl,
        reqTelemetry,
        currentRound,
        writeSSE,
      );
    } catch (readErr) {
      // Stream error that was NOT handled by executeRound (unknown category)
      clearRoundTimer();
      if (currentRound) endRound(currentRound, roundUsage, "error");
      throw readErr;
    }
    clearRoundTimer();
    roundUsage = result.roundUsage;

    // Sync mutable state back from roundState
    currentMessages = roundState.currentMessages;

    // Merge usage and finalize round telemetry
    if (roundUsage) {
      accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
      accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
      accumulatedUsage.total_tokens += roundUsage.total_tokens;
    }
    if (currentRound) endRound(currentRound, roundUsage, result.finishReason);

    // Detect output truncation: model hit max_tokens ceiling but reported "stop"
    // instead of "length". The streamInterceptor already handles honest "length"
    // finish reasons — this catches the case where the backend misreports "stop".
    const effectiveMaxTokens = streamConfig.effectiveMaxTokens;
    if (
      roundUsage &&
      !result.hasToolCalls &&
      result.finishReason === "stop" &&
      roundUsage.completion_tokens >= effectiveMaxTokens
    ) {
      log.warn(
        `${logTag} Output truncated: completion_tokens (${roundUsage.completion_tokens}) reached max_tokens (${effectiveMaxTokens})`,
        conversationId,
      );
      await writeSSE(JSON.stringify({
        type: "content",
        content: "\n\n---\n*[Output truncated — reached token limit. Send a follow-up message to continue.]*\n",
      }));
    }

    // If the round ended due to a handled error, telemetry was already reported
    if (result.finishReason === "error" || result.finishReason === "stalled" || result.finishReason === "timeout") {
      endRequest(reqTelemetry);
      return;
    }

    // No tool calls → either finalize or retry if content is empty
    if (!result.hasToolCalls) {
      // Follow-up round produced no content (thinking exhaustion / DSML confusion).
      // Retry exactly once. For remote models, inject a synthesis nudge since
      // disableThinking only affects local models.
      if (isFollowUpRound && !result.assistantContent && maxRounds > 0 && !nudgeRetried) {
        nudgeRetried = true;
        log.warn(
          `${logTag} Follow-up round produced no content, retrying once`,
          conversationId,
        );
        if (remoteConfig) {
          currentMessages.push({
            role: "user" as const,
            content: "[System] You have tool results available above. Synthesize them into a clear, helpful response for the user. Do not call any more tools.",
          });
        }
        // Let the while loop continue for one more attempt.
      } else {
        // Guard: if stream ended with zero content, try to rescue from thinking
        if (roundState.totalContentChars === 0) {
          const thinking = roundState.accumulatedThinking?.trim();
          // Rescue substantive thinking text (strip any DSML markup)
          const rescued = thinking && thinking.length > 50
            ? thinking.replace(/<\uff5c[A-Z]+\uff5c[\s\S]*$/g, "").trim()
            : "";
          if (rescued) {
            log.warn(
              `${logTag} Rescuing ${rescued.length} chars from thinking as content (model misrouted output)`,
              conversationId,
            );
            await writeSSE(JSON.stringify({ type: "content", content: rescued }));
            roundState.totalContentChars = rescued.length;
            roundState.finalAssistantContent = rescued;
          } else {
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
        }
        await finalizeStream({
          accumulatedUsage,
          totalContentChars: roundState.totalContentChars,
          reqTelemetry,
          writeSSE,
          userMessage,
          finalAssistantContent: roundState.finalAssistantContent,
          conversationId,
        });
        return;
      }
    }

    isFollowUpRound = true; // Next round is a follow-up after tool execution
  }

  // Max rounds exceeded
  await finalizeStream({
    accumulatedUsage,
    totalContentChars: roundState.totalContentChars,
    reqTelemetry,
    writeSSE,
    userMessage,
    finalAssistantContent: roundState.finalAssistantContent,
    conversationId,
  });

  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`${logTag} Unhandled orchestration error (round ${roundNumber}): ${msg}`, conversationId);
    if (roundState.streamClosed) {
      log.error(`${logTag} Cannot deliver error to client -- stream already closed`, conversationId);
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
