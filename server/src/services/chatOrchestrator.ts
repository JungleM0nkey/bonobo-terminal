/**
 * chatOrchestrator.ts
 *
 * Extracts the shared streaming/tool-calling loop from the /chat and /chat/upload
 * route handlers into a single reusable function.  Both routes call
 * `orchestrateChat()` after they have finished request parsing and validation.
 */

import { streamChatCompletion, LLMError } from "./llmService.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { selectToolsWithMeta } from "./toolRouter.js";
import type { ToolSelectionMeta } from "./toolRouter.js";
import { repomapService } from "./repomapService.js";
import { detectSSHSessions, buildSSHContext } from "./sshDetector.js";
import { ptyManager } from "./ptyManager.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import {
  StreamInterceptor,
  SSELineBuffer,
} from "./streamInterceptor.js";
import { executeTool } from "./toolExecutor.js";
import { getSessionState } from "./sessionState.js";
import { getConversation } from "./conversationStore.js";
import {
  truncateContent,
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  isCodeRelated,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "./llamaManager.js";
import { findPreset, resolveApiKey } from "../config/modelPresets.js";
import { memoryService } from "./memoryService.js";
import { extractAndSaveMemories } from "./memoryExtractor.js";
import { getCliToolContext } from "./cliToolLayer.js";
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

/** Max completion tokens requested from the LLM. */
const MAX_COMPLETION_TOKENS = 2048;

/** Stall timeout: abort if no SSE chunk received within this window (local models only). */
const LOCAL_STALL_TIMEOUT_MS = 60_000;

/** Overall round timeout: abort if a single LLM round exceeds this duration (local models only).
 *  Catches cases where the model keeps sending data (e.g. thinking tokens) but never finishes. */
const LOCAL_ROUND_TIMEOUT_MS = 120_000;

/** Max time to wait for model to become ready during a swap (request queuing). */
const SWAP_WAIT_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// Extracted helpers (previously inlined / triplicated in orchestrateChat)
// ---------------------------------------------------------------------------

/** Check if an error is a connection-level failure (not an LLM API error). */
function isConnectionError(err: unknown, rawMsg: string): boolean {
  return (
    !(err instanceof LLMError) &&
    /fetch failed|unable to connect|econnrefused|network|timeout|socket.*closed|connection.*reset/i.test(rawMsg)
  );
}

/** Estimate fallback usage when the API doesn't provide token counts. */
function estimateFallbackUsage(
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
  totalContentChars: number,
): void {
  if (usage.total_tokens === 0 && totalContentChars > 0) {
    usage.completion_tokens = Math.ceil(totalContentChars / 4);
    usage.total_tokens = usage.completion_tokens;
  }
}

/**
 * Finalize the SSE stream: emit usage, [DONE], and fire-and-forget memory extraction.
 * Consolidates the 3 duplicated exit paths that were previously in orchestrateChat.
 */
async function finalizeStream(params: {
  accumulatedUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  totalContentChars: number;
  reqTelemetry: ReturnType<typeof startRequest>;
  writeSSE: (data: string) => Promise<void>;
  userMessage: string;
  finalAssistantContent: string;
  conversationId: string;
}): Promise<void> {
  estimateFallbackUsage(params.accumulatedUsage, params.totalContentChars);
  endRequest(params.reqTelemetry);
  if (params.accumulatedUsage.total_tokens > 0) {
    await params.writeSSE(
      JSON.stringify({ type: "usage", usage: params.accumulatedUsage }),
    );
  }
  await params.writeSSE("[DONE]");
  // Post-hoc memory extraction (fire-and-forget, never blocks response)
  if (params.userMessage && params.finalAssistantContent) {
    extractAndSaveMemories(
      params.userMessage,
      params.finalAssistantContent,
      params.conversationId,
    ).catch((err) => console.warn("[memory-extractor] fire-and-forget error:", getErrorMessage(err)));
  }
}

/**
 * Wait for llamaManager to enter "running" state.
 * Resolves true if running, false if timed out or entered error/stopped.
 */
function waitForModelReady(timeoutMs: number): Promise<boolean> {
  if (llamaManager.status === "running") return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      llamaManager.off("status", handler);
      resolve(false);
    }, timeoutMs);

    const handler = (payload: { status: string }) => {
      if (payload.status === "running") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(true);
      } else if (payload.status === "stopped") {
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      } else if (payload.status === "error" && !llamaManager.autoRestartPending) {
        // Only give up on error if no auto-restart is coming
        clearTimeout(timer);
        llamaManager.off("status", handler);
        resolve(false);
      }
      // "starting" / "stopping" / "error" with pending restart → keep waiting
    };
    llamaManager.on("status", handler);
  });
}

// ---------------------------------------------------------------------------
// Helper functions (previously duplicated / inlined in both routes)
// ---------------------------------------------------------------------------

/** Get the active model preset (or null). Exported for shared use across modules. */
export function getActivePreset(): ModelPreset | null {
  const config = llamaManager.getConfig();
  return (config.activePresetId ? findPreset(config.activePresetId) : undefined) ?? null;
}

/**
 * Whether the preset uses native tool calling.
 * Remote presets always support native tool calling.
 * Local presets check both the preset flag AND whether the running server actually supports it.
 */
async function useNativeToolCalling(
  preset?: ModelPreset | null,
): Promise<boolean> {
  if (preset?.remote) return true; // Remote APIs always support OpenAI tools format
  if (!preset?.nativeToolCalling) return false;
  return llamaManager.supportsNativeTools();
}

/**
 * Resolve remote provider config from a preset.
 * Returns baseUrl + authHeader for remote presets, or undefined for local.
 */
function resolveRemoteConfig(
  preset?: ModelPreset | null,
): { baseUrl: string; authHeader: string; modelId: string } | undefined {
  if (!preset?.remote || !preset.baseUrl) return undefined;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) {
    throw new Error(
      `Remote model "${preset.id}" requires env var ${preset.apiKeyEnv} to be set`,
    );
  }
  return {
    baseUrl: preset.baseUrl,
    authHeader: `Bearer ${apiKey}`,
    modelId: preset.remoteModelId ?? preset.id,
  };
}

// ---------------------------------------------------------------------------
// Orchestration interface & main function
// ---------------------------------------------------------------------------

/** Sampling parameters forwarded to the LLM. */
export interface SamplingParams {
  temperature?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
  seed?: number;
}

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
  } = params;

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
  let consecutiveReadTerminal = 0; // Detect read_terminal loops
  let consecutiveErrors = 0; // Detect repeated failed tool calls

  // --- Telemetry ---
  const reqTelemetry = startRequest(conversationId, {
    presetId: preset?.id ?? "unknown",
    presetLabel: preset?.label ?? "unknown",
    remote: !!remoteConfig,
    nativeToolCalling: nativeTools,
    modelId: remoteConfig?.modelId ?? model ?? "local",
    systemPromptLength: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.length : 0,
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
      console.warn(`${logTag} SSE write failed, closing stream:`, getErrorMessage(err));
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
  try {

  while (maxRounds-- > 0 && !streamClosed) {
    roundNumber++;
    currentRound = startRound(reqTelemetry, roundNumber);

    // Compute effective max tokens -- follow-up rounds after tool execution get more
    // room so the model can think AND produce a visible answer.
    const effectiveMaxTokens = isFollowUpRound ? 4096 : MAX_COMPLETION_TOKENS;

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
        });
      }
    } catch (trimErr) {
      console.warn(
        `[smartTrim] Failed, falling back to basic trimming: ${getErrorMessage(trimErr)}`,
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
    if (!remoteConfig) {
      // Auto-abort after LOCAL_ROUND_TIMEOUT_MS (120s) for local models
      const timer = setTimeout(() => roundAbortCtrl.abort(new Error("Round timeout")), LOCAL_ROUND_TIMEOUT_MS);
      roundAbortCtrl.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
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
        console.warn(
          `${logTag} Remote failed (${err.status}), falling back to local`,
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
        const fallbackCliContext = getCliToolContext();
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
            ...samplingParams,
          });
        } catch (localErr) {
          const rawLocalMsg = getErrorMessage(localErr);
          console.error("Local fallback also failed:", rawLocalMsg);
          const localMsg = isConnectionError(localErr, rawLocalMsg)
            ? "Local model also unavailable — the LLM server is not responding."
            : rawLocalMsg;
          await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
          await writeSSE("[DONE]");
          if (currentRound) endRound(currentRound, null, "error");
          return;
        }
      } else {
        const rawMsg = getErrorMessage(err);
        console.error("LLM request failed:", rawMsg);

        // Connection error + auto-restart pending → wait for recovery and retry once
        if (isConnectionError(err, rawMsg) && llamaManager.autoRestartPending) {
          console.log("[chat] Connection failed but auto-restart pending — waiting for recovery");
          await writeSSE(JSON.stringify({ type: "content", content: "\n\n*Model crashed mid-response — waiting for auto-restart...*\n\n" }));
          const recovered = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
          if (recovered) {
            console.log("[chat] Model recovered after crash — retrying request");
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
                ...samplingParams,
              });
              // Success — fall through to response body processing below
            } catch (retryErr) {
              const retryMsg = getErrorMessage(retryErr);
              console.error("Retry after auto-restart also failed:", retryMsg);
              await writeSSE(JSON.stringify({ type: "error", error: `Model restarted but request still failed: ${retryMsg}` }));
              await writeSSE("[DONE]");
              if (currentRound) endRound(currentRound, null, "error");
              return;
            }
          } else {
            await writeSSE(JSON.stringify({ type: "error", error: "Model crashed and auto-restart failed. Try restarting from Settings." }));
            await writeSSE("[DONE]");
            if (currentRound) endRound(currentRound, null, "error");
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
      return;
    }

    const interceptor = new StreamInterceptor();
    const reader = llmResponse.body.getReader();
    const decoder = new TextDecoder();
    const sseBuffer = new SSELineBuffer();
    let assistantContent = "";
    let hasToolCalls = false;
    let roundUsage: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    } | null = null;

    // Stall timeout: abort if no chunk received within LOCAL_STALL_TIMEOUT_MS (local models only).
    // Remote APIs have their own timeouts and may legitimately take longer (e.g. large models).
    const stallTimeoutMs = remoteConfig ? 0 : LOCAL_STALL_TIMEOUT_MS;

    try {
      while (true) {
        let done: boolean;
        let value: Uint8Array | undefined;
        if (stallTimeoutMs > 0) {
          let stallTimer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error("LLM stream stalled — no data received for 60s")), stallTimeoutMs);
          });
          try {
            ({ done, value } = await Promise.race([reader.read(), timeout]));
          } finally {
            clearTimeout(stallTimer);
          }
        } else {
          ({ done, value } = await reader.read());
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
              const toolResult = await executeTool(conversationId, tc);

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

              const charLimit = DISCOVERY_TOOLS.has(tc.name)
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
              const result = currentMessages.findLast((m) => m.tool_call_id === tc.id);
              const content = result?.content ?? "";
              return (
                content.startsWith("[stderr]") ||
                (content === "[exit code: 0]" && content.length < 20)
              );
            });

            if (allReadTerminal) {
              consecutiveReadTerminal++;
            } else {
              consecutiveReadTerminal = 0;
            }
            if (allErrors) {
              consecutiveErrors++;
            } else {
              consecutiveErrors = 0;
            }

            // Break out if stuck: 3+ consecutive read_terminal calls or 3+ consecutive errors
            if (consecutiveReadTerminal >= 3 || consecutiveErrors >= 3) {
              console.warn(
                `${logTag} Stuck detection: ${consecutiveReadTerminal >= 3 ? "read_terminal loop" : "repeated errors"} — injecting hint (round ${roundNumber})`,
              );
              currentMessages.push({
                role: "user",
                content:
                  "[System] You appear to be stuck in a loop. Stop retrying and present what you have. " +
                  "If a command keeps failing, explain the issue to the user instead of retrying.",
              });
            }

            // Wrap-up nudge: after 6 tool-calling rounds, tell the model to produce output
            if (roundNumber >= 6 && consecutiveReadTerminal < 3 && consecutiveErrors < 3) {
              console.warn(`${logTag} Round ${roundNumber} — injecting wrap-up nudge`);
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
        console.error(`${logTag} ${reason}`);
        await writeSSE(JSON.stringify({ type: "error", error: "The model stopped responding. Try again or restart the model from Settings." }));
        await writeSSE("[DONE]");
        if (currentRound) endRound(currentRound, roundUsage, isTimeout ? "timeout" : "stalled");
        endRequest(reqTelemetry);
        return;
      }
      // Log diagnostic info for non-stall stream errors before re-throwing
      console.error(
        `${logTag} Stream read error in round ${roundNumber}:`,
        msg,
        `| contentChars=${assistantContent.length}`,
        `| roundUsage=${roundUsage ? `${roundUsage.prompt_tokens}p/${roundUsage.completion_tokens}c` : "none"}`,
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
        console.warn(
          `${logTag} Follow-up round produced no content, retrying once`,
        );
        // Don't push a system message -- disableThinking handles it at the template level.
        // Just let the while loop continue for one more attempt.
      } else {
        // Guard: if stream ended with zero content, notify the user
        if (totalContentChars === 0) {
          console.warn(
            `${logTag} Stream ended with zero content chars (model may have only emitted thinking tokens or returned empty)`,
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
    console.error(`${logTag} Unhandled orchestration error (round ${roundNumber}):`, msg);
    if (streamClosed) {
      console.error(`${logTag} Cannot deliver error to client — stream already closed`);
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

// ---------------------------------------------------------------------------
// Pre-orchestration helpers
// ---------------------------------------------------------------------------

/**
 * Assemble the common pre-orchestration context that both routes need:
 * tools, repomap, SSH context, preset resolution, system prompt, and messages.
 *
 * This avoids duplicating the session setup code in both route handlers.
 */
export interface PreOrchestrationParams {
  message: string;
  conversationId: string;
  model?: string | null;
  history?: ChatMessage[];
  /** For the upload route: multi-part user content instead of plain text. */
  userContent?: ChatMessage["content"];
}

export interface PreOrchestrationResult {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  preset: ModelPreset | null;
  remoteConfig: ReturnType<typeof resolveRemoteConfig>;
  nativeTools: boolean;
  session: ReturnType<typeof getSessionState>;
  repomap: string;
  sshContext: string | undefined;
  terminalContext: string | undefined;
  memoryContext: string | undefined;
  toolSelectionMeta: ToolSelectionMeta;
}

/**
 * Shared pre-orchestration setup used by both `/chat` and `/chat/upload`.
 *
 * Returns null + an error string if the request should be rejected (e.g.
 * missing API key for a remote preset).
 */
export async function prepareOrchestration(
  params: PreOrchestrationParams,
): Promise<
  | { ok: true; result: PreOrchestrationResult }
  | { ok: false; error: string }
> {
  const { message, conversationId, model, history } = params;

  const conv = getConversation(conversationId);
  const session = getSessionState(conversationId, conv?.cwd);

  // Store current user query for intent-driven filtering in web tools
  session.setQuery(message);

  // Extract task from first user message if not set
  if (!session.hasTask()) {
    session.setTask(message.slice(0, 100));
  }

  // Dynamically select tools based on user message
  const toolSelectionMeta = selectToolsWithMeta(message);
  const tools = toolSelectionMeta.tools;

  // Generate repomap only for code-related messages (saves ~1500 tokens)
  const repomap = isCodeRelated(message)
    ? await repomapService.generate(session.cwd)
    : "";

  // Detect SSH session from terminal scrollback
  let sshContext: string | undefined;
  let terminalContext: string | undefined;
  const scrollback = ptyManager.getScrollback(conversationId, 100);
  if (scrollback) {
    const sshSession = detectSSHSessions(scrollback);
    if (sshSession) {
      sshContext = buildSSHContext(sshSession);
    }

    // Extract recent terminal context (last 10 lines, skip mirrored AI output)
    const recentLines = scrollback.split("\n").slice(-10).join("\n");
    if (recentLines) {
      const filtered = recentLines
        .split("\n")
        .filter((l) => !l.includes("AI: exec_command") && !l.includes("──────────────"))
        .join("\n")
        .trim();
      if (filtered && filtered.length > 20) {
        terminalContext = filtered.slice(0, 1750); // ~500 tokens
      }
    }
  }

  // Resolve model preset and provider config
  const modelStr = model ?? undefined;
  const preset = (modelStr ? findPreset(modelStr) : null) ?? getActivePreset();
  if (preset?.remote && !resolveApiKey(preset)) {
    return { ok: false, error: "Remote model API key not configured" };
  }
  const remoteConfig = resolveRemoteConfig(preset);

  // Readiness gate: reject requests when local model isn't available
  if (!remoteConfig) {
    const status = llamaManager.status;
    if (status === "stopped") {
      return { ok: false, error: "Model is stopped. Start it from Settings or switch to a remote preset." };
    }
    if (status === "stopping") {
      console.log("[chat] Model is stopping (likely swapping) — queuing request (up to 30s)");
      const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
      if (!ready) {
        return { ok: false, error: "Model shut down and did not restart. Try starting it from Settings." };
      }
    }
    if (status === "starting") {
      console.log("[chat] Model is starting — queuing request (up to 30s)");
      const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
      if (!ready) {
        const finalStatus = llamaManager.status;
        const errDetail = finalStatus === "error" ? (llamaManager.error ?? "unknown") : finalStatus;
        return { ok: false, error: `Model did not become ready in time (${errDetail}). Try again or switch presets.` };
      }
      // Model is now running — fall through to continue normally
    }
    if (status === "error") {
      // If auto-restart is pending, wait for it instead of rejecting immediately
      if (llamaManager.autoRestartPending) {
        console.log("[chat] Model crashed but auto-restart pending — waiting up to 30s");
        const ready = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
        if (!ready) {
          const errDetail = llamaManager.error ?? "unknown error";
          return { ok: false, error: `Model crashed and auto-restart failed: ${errDetail}. Try restarting from Settings.` };
        }
        // Model recovered — fall through to continue normally
      } else {
        const errDetail = llamaManager.error ?? "unknown error";
        return { ok: false, error: `Model is in error state: ${errDetail}. Try restarting from Settings.` };
      }
    }
  }

  // Proactive memory injection: search MindBase for relevant past context
  let memoryContext: string | undefined;
  try {
    const memories = await memoryService.search(message, 5);
    if (memories.length > 0) {
      const relevant = memories.filter((m) => m.score > 0.3);
      if (relevant.length > 0) {
        memoryContext = relevant.map((m) => `- ${m.content}`).join("\n");
        console.log(`[memory] Injected ${relevant.length} relevant memories`);
      }
    }
  } catch (err) {
    // MindBase unavailable — degrade gracefully
    console.debug("[memory] MindBase unreachable, skipping injection:", getErrorMessage(err));
  }

  // Build messages array: system prompt + history + new user message
  const nativeTools = await useNativeToolCalling(preset);
  const cliToolContext = getCliToolContext();
  const systemPrompt = buildSystemPrompt({
    cwd: session.cwd,
    tools,
    sessionState: session.serialize() || undefined,
    repomap: repomap || undefined,
    sshContext,
    terminalContext,
    model: remoteConfig?.modelId ?? modelStr,
    nativeToolCalling: nativeTools,
    memoryContext,
    cliToolContext: cliToolContext || undefined,
  });

  // The user content can be either plain text or multi-part (vision)
  const userContent = params.userContent ?? message;

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...(history ?? []),
    { role: "user", content: userContent },
  ];

  return {
    ok: true,
    result: {
      messages,
      tools,
      preset,
      remoteConfig,
      nativeTools,
      session,
      repomap,
      sshContext,
      terminalContext,
      memoryContext,
      toolSelectionMeta,
    },
  };
}
