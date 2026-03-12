/**
 * chatOrchestrator.ts
 *
 * Extracts the shared streaming/tool-calling loop from the /chat and /chat/upload
 * route handlers into a single reusable function.  Both routes call
 * `orchestrateChat()` after they have finished request parsing and validation.
 */

import { streamChatCompletion, LLMError } from "./llmService.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { selectTools } from "./toolRouter.js";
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
import { getConversation } from "../routes/conversations.js";
import {
  truncateContent,
  smartTrimMessages,
  isCodeRelated,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "./llamaManager.js";
import { findPreset, resolveApiKey } from "../config/modelPresets.js";
import type { ModelPreset } from "../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../types/index.js";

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

// ---------------------------------------------------------------------------
// Helper functions (previously duplicated / inlined in both routes)
// ---------------------------------------------------------------------------

/** Get the active model preset (or null). */
function getActivePreset(): ModelPreset | null {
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
  /** Log prefix for console messages, e.g. "[chat]" or "[chat/upload]". */
  logTag: string;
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
    logTag,
  } = params;

  let currentMessages = [...params.messages];
  let maxRounds = 10; // prevent infinite loops
  let streamClosed = false;
  const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let totalContentChars = 0; // Track content length for usage estimation fallback
  let isFollowUpRound = false; // Track if we're in a post-tool-execution round
  let nudgeRetried = false; // Limit empty-response retry to exactly one attempt
  const usedToolNames = new Set<string>(); // Track tools invoked across rounds for pruning

  const writeSSE = async (data: string) => {
    if (streamClosed) return;
    try {
      await rawWriteSSE(data);
    } catch {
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

  while (maxRounds-- > 0 && !streamClosed) {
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
      currentMessages = await smartTrimMessages(currentMessages, budget, userMessage);
    } catch (trimErr) {
      console.warn(
        `[smartTrim] Failed, using untrimmed: ${getErrorMessage(trimErr)}`,
      );
    }

    // On follow-up rounds, prune tools to only those already used + core
    // to reduce prompt overhead for the 9B model.
    const roundTools = isFollowUpRound && usedToolNames.size > 0
      ? tools.filter((t, i) => i < 8 || usedToolNames.has(t.name))
      : tools;

    let llmResponse: Response;
    const disableThinking = !!(isFollowUpRound && !remoteConfig);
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
        const fallbackPrompt = buildSystemPrompt({
          cwd,
          tools,
          sessionState,
          repomap,
          sshContext,
          terminalContext,
          model,
          nativeToolCalling: localNativeTools,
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
          const localMsg = getErrorMessage(localErr);
          console.error("Local fallback also failed:", localMsg);
          await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
          await writeSSE("[DONE]");
          return;
        }
      } else {
        const msg = getErrorMessage(err);
        console.error("LLM request failed:", msg);
        if (err instanceof LLMError && err.isRateLimit) {
          await writeSSE(
            JSON.stringify({
              type: "rate_limit",
              error: msg,
              retryAfter: err.retryAfter,
            }),
          );
        } else {
          await writeSSE(JSON.stringify({ type: "error", error: msg }));
        }
        await writeSSE("[DONE]");
        return;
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

    try {
      while (true) {
        const { done, value } = await reader.read();

        // Get complete SSE data lines (buffering partial lines across chunks)
        const sseDataItems = done
          ? sseBuffer.flush()
          : sseBuffer.feed(decoder.decode(value, { stream: true }));

        for (const dataStr of sseDataItems) {
          if (streamClosed) break;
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
            assistantContent += result.contentDelta;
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

              const toolResult = await executeTool(conversationId, tc);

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

            // Reset for next round
            assistantContent = "";
          }

          if (result.isDone && !hasToolCalls) {
            if (roundUsage) {
              accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
              accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
              accumulatedUsage.total_tokens += roundUsage.total_tokens;
            }
            // Fallback: estimate usage when remote API doesn't provide it
            if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
              accumulatedUsage.completion_tokens = Math.ceil(
                totalContentChars / 4,
              );
              accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
            }
            if (accumulatedUsage.total_tokens > 0) {
              await writeSSE(
                JSON.stringify({ type: "usage", usage: accumulatedUsage }),
              );
            }
            await writeSSE("[DONE]");
            return;
          }
        }

        if (done) break;
      }
    } finally {
      reader.releaseLock();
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
        if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
          accumulatedUsage.completion_tokens = Math.ceil(
            totalContentChars / 4,
          );
          accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
        }
        if (accumulatedUsage.total_tokens > 0) {
          await writeSSE(
            JSON.stringify({ type: "usage", usage: accumulatedUsage }),
          );
        }
        await writeSSE("[DONE]");
        return;
      }
    }

    isFollowUpRound = true; // Next round is a follow-up after tool execution
    hasToolCalls = false;
  }

  // Max rounds exceeded
  if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
    accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
    accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
  }
  if (accumulatedUsage.total_tokens > 0) {
    await writeSSE(
      JSON.stringify({ type: "usage", usage: accumulatedUsage }),
    );
  }
  await writeSSE("[DONE]");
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
  const tools = selectTools(message);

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

  // Build messages array: system prompt + history + new user message
  const nativeTools = await useNativeToolCalling(preset);
  const systemPrompt = buildSystemPrompt({
    cwd: session.cwd,
    tools,
    sessionState: session.serialize() || undefined,
    repomap: repomap || undefined,
    sshContext,
    terminalContext,
    model: remoteConfig?.modelId ?? modelStr,
    nativeToolCalling: nativeTools,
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
    },
  };
}
