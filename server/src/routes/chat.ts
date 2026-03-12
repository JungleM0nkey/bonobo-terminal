import { Hono } from "hono";
import { z } from "zod";
import { streamSSE } from "hono/streaming";
import { streamChatCompletion, LLMError } from "../services/llmService.js";
import { buildSystemPrompt } from "../services/systemPrompt.js";
import { selectTools } from "../services/toolRouter.js";
import { repomapService } from "../services/repomapService.js";
import { detectSSHSessions, buildSSHContext } from "../services/sshDetector.js";
import { ptyManager } from "../services/ptyManager.js";
import {
  StreamInterceptor,
  SSELineBuffer,
} from "../services/streamInterceptor.js";
import { executeTool } from "../services/toolExecutor.js";
import { getSessionState } from "../services/sessionState.js";
import { getConversation } from "./conversations.js";
import {
  truncateContent,
  smartTrimMessages,
  isCodeRelated,
  computePromptBudget,
} from "../services/contextManager.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset, resolveApiKey } from "../config/modelPresets.js";
import type { ModelPreset } from "../config/modelPresets.js";
import type { ChatMessage, ContentPart } from "../types/index.js";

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

/** Get the active model preset (or null). */
function getActivePreset() {
  const config = llamaManager.getConfig();
  return config.activePresetId ? findPreset(config.activePresetId) : null;
}

function getPromptBudget(preset?: ModelPreset | null): number {
  const contextSize = preset?.contextSize ?? 8192;
  return computePromptBudget(contextSize, MAX_COMPLETION_TOKENS);
}

/**
 * Whether the preset uses native tool calling.
 * Remote presets always support native tool calling.
 * Local presets check both the preset flag AND whether the running server actually supports it.
 */
async function useNativeToolCalling(preset?: ModelPreset | null): Promise<boolean> {
  if (preset?.remote) return true; // Remote APIs always support OpenAI tools format
  if (!preset?.nativeToolCalling) return false;
  return llamaManager.supportsNativeTools();
}

/** Resolve remote provider config from a preset.
 *  Returns baseUrl + authHeader for remote presets, or undefined for local. */
function resolveRemoteConfig(preset?: ModelPreset | null): {
  baseUrl: string; authHeader: string; modelId: string;
} | undefined {
  if (!preset?.remote || !preset.baseUrl) return undefined;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) {
    throw new Error(
      `Remote model "${preset.id}" requires env var ${preset.apiKeyEnv} to be set`
    );
  }
  return {
    baseUrl: preset.baseUrl,
    authHeader: `Bearer ${apiKey}`,
    modelId: preset.remoteModelId ?? preset.id,
  };
}

const chatRoutes = new Hono();

// Per-conversation mutex to prevent concurrent request corruption
const conversationLocks = new Map<string, Promise<unknown>>();
async function acquireConversationLock(conversationId: string): Promise<() => void> {
  // Read the current tail and synchronously replace it before any await
  const prev = conversationLocks.get(conversationId) ?? Promise.resolve();
  let release!: () => void;
  const next = prev.then(() => new Promise<void>((r) => { release = r; }));
  conversationLocks.set(conversationId, next); // synchronous — no race window
  await prev;
  return () => {
    if (conversationLocks.get(conversationId) === next) {
      conversationLocks.delete(conversationId);
    }
    release();
  };
}

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

const chatRequestSchema = z.object({
  message: z.string().min(1),
  conversationId: z.string(),
  model: z.string().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "tool"]),
        content: z.string().nullable(),
        tool_calls: z.any().optional(),
        tool_call_id: z.string().optional(),
      })
    )
    .max(200)
    .optional(),
  // Optional sampling parameters
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  min_p: z.number().min(0).max(1).optional(),
  repeat_penalty: z.number().min(0).max(3).optional(),
  seed: z.number().int().optional(),
});

// POST /api/chat — sends user message, returns SSE stream
chatRoutes.post("/chat", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = chatRequestSchema.safeParse(body);

  if (!parsed.success) {
    return c.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      400
    );
  }

  const {
    message, conversationId, model, history,
    temperature, top_p, min_p, repeat_penalty, seed,
  } = parsed.data;
  const samplingParams = { temperature, topP: top_p, minP: min_p, repeatPenalty: repeat_penalty, seed };
  const conv = getConversation(conversationId);
  const session = getSessionState(conversationId, conv?.cwd);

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
  const scrollback = ptyManager.getScrollback(conversationId, 100);
  if (scrollback) {
    const sshSession = detectSSHSessions(scrollback);
    if (sshSession) {
      sshContext = buildSSHContext(sshSession);
    }
  }

  // Resolve model preset and provider config
  const preset = (model ? findPreset(model) : null) ?? getActivePreset();
  if (preset?.remote && !resolveApiKey(preset)) {
    return c.json({ error: "Remote model API key not configured" }, 400);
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
    model: remoteConfig?.modelId ?? model,
    nativeToolCalling: nativeTools,
  });

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...(history ?? []),
    { role: "user", content: message },
  ];

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      try {
      // Support multi-round tool calling
      let currentMessages = [...messages];
      let maxRounds = 10; // prevent infinite loops
      let streamClosed = false;
      const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
      let totalContentChars = 0; // Track content length for usage estimation fallback

      const writeSSE = async (data: string) => {
        if (streamClosed) return;
        try {
          await stream.writeSSE({ data });
        } catch {
          streamClosed = true;
        }
      };

      // Notify frontend which tools are active for this request
      await writeSSE(JSON.stringify({
        type: "tools",
        names: tools.map((t) => t.name),
      }));
      if (streamClosed) return;

      while (maxRounds-- > 0 && !streamClosed) {
        // Smart trim: embedding-based relevance scoring + optional summarization.
        // Falls back to basic oldest-first trimming if melmbox is unreachable.
        try {
          currentMessages = await smartTrimMessages(currentMessages, getPromptBudget(preset), message);
        } catch (trimErr) {
          console.warn(`[smartTrim] Failed, using untrimmed: ${(trimErr as Error).message}`);
        }

        let llmResponse: Response;
        try {
          llmResponse = await streamChatCompletion({
            messages: currentMessages,
            model: remoteConfig?.modelId ?? model,
            tools,
            nativeToolCalling: nativeTools,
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
            console.warn(`[chat] Remote failed (${err.status}), falling back to local`);
            await writeSSE(JSON.stringify({
              type: "fallback",
              from: remoteConfig.modelId,
              reason: err.isRateLimit ? "rate_limit" : `error_${err.status}`,
              retryAfter: err.retryAfter,
            }));
            const localNativeTools = await llamaManager.supportsNativeTools();
            // Rebuild system prompt for local model's tool calling mode
            const fallbackPrompt = buildSystemPrompt({
              cwd: session.cwd,
              tools,
              sessionState: session.serialize() || undefined,
              repomap: repomap || undefined,
              sshContext,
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
              const localMsg = localErr instanceof Error ? localErr.message : String(localErr);
              console.error("Local fallback also failed:", localMsg);
              await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
              await writeSSE("[DONE]");
              return;
            }
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            console.error("LLM request failed:", msg);
            if (err instanceof LLMError && err.isRateLimit) {
              await writeSSE(JSON.stringify({
                type: "rate_limit",
                error: msg,
                retryAfter: err.retryAfter,
              }));
            } else {
              await writeSSE(JSON.stringify({ type: "error", error: msg }));
            }
            await writeSSE("[DONE]");
            return;
          }
        }

        if (!llmResponse.body) {
          await writeSSE(JSON.stringify({
            type: "error",
            error: "No response body from LLM",
          }));
          await writeSSE("[DONE]");
          return;
        }

        const interceptor = new StreamInterceptor();
        const reader = llmResponse.body.getReader();
        const decoder = new TextDecoder();
        const sseBuffer = new SSELineBuffer();
        let assistantContent = "";
        let hasToolCalls = false;
        let roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;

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
                await writeSSE(JSON.stringify({
                  type: "thinking",
                  content: result.thinkingDelta,
                }));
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
                await writeSSE(JSON.stringify({
                  type: "content",
                  content: result.contentDelta,
                }));
                if (streamClosed) break;
              }

              // Tool call complete — execute tools
              if (result.isToolCallComplete) {
                hasToolCalls = true;
                const toolCalls = interceptor.flushToolCalls();

                // Notify frontend about tool calls
                await writeSSE(JSON.stringify({
                  type: "tool_calls",
                  calls: toolCalls.map((t) => ({
                    id: t.id,
                    name: t.name,
                    arguments: t.arguments,
                  })),
                }));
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
                  // Notify frontend that tool execution is starting
                  await writeSSE(JSON.stringify({
                    type: "tool_executing",
                    tool_call_id: tc.id,
                    name: tc.name,
                  }));

                  const toolResult = await executeTool(
                    conversationId,
                    tc
                  );

                  const charLimit = DISCOVERY_TOOLS.has(tc.name)
                    ? MAX_DISCOVERY_RESULT_CHARS
                    : MAX_TOOL_RESULT_CHARS;
                  currentMessages.push({
                    role: "tool",
                    content: truncateContent(toolResult.content, charLimit),
                    tool_call_id: tc.id,
                  });

                  // Notify frontend of tool result
                  await writeSSE(JSON.stringify({
                    type: "tool_result",
                    tool_call_id: tc.id,
                    result: toolResult,
                  }));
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
                  accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
                  accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
                }
                if (accumulatedUsage.total_tokens > 0) {
                  await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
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
          // Guard: if stream ended with zero content, notify the user
          if (totalContentChars === 0) {
            console.warn("[chat] Stream ended with zero content chars (model may have only emitted thinking tokens or returned empty)");
            await writeSSE(JSON.stringify({
              type: "content",
              content: "*The model returned an empty response. This can happen when the model spends its entire token budget on reasoning without producing a final answer. Try rephrasing your question or switching to a different model.*",
            }));
          }
          if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
            accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
            accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
          }
          if (accumulatedUsage.total_tokens > 0) {
            await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
          }
          await writeSSE("[DONE]");
          return;
        }

        hasToolCalls = false;
      }

      // Max rounds exceeded
      if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
        accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
        accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
      }
      if (accumulatedUsage.total_tokens > 0) {
        await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
      }
      await writeSSE("[DONE]");
      } finally {
        releaseLock();
      }
    });
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown error";
    console.error(
      `Chat error for conversation ${conversationId}:`,
      errorMsg
    );
    return c.json({ error: errorMsg }, 502);
  }
});

// POST /api/chat/upload — multipart chat with file attachment (vision)
chatRoutes.post("/chat/upload", async (c) => {
  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Invalid multipart form data" }, 400);
  }

  const message = formData.get("message");
  const conversationId = formData.get("conversationId");
  const model = formData.get("model") as string | null;
  const historyRaw = formData.get("history") as string | null;
  const file = formData.get("file");

  // Optional sampling params from FormData (validated with same ranges as JSON route)
  const rawTemp = formData.get("temperature") ? Number(formData.get("temperature")) : undefined;
  const rawTopP = formData.get("top_p") ? Number(formData.get("top_p")) : undefined;
  const rawMinP = formData.get("min_p") ? Number(formData.get("min_p")) : undefined;
  const rawRepeat = formData.get("repeat_penalty") ? Number(formData.get("repeat_penalty")) : undefined;
  const rawSeed = formData.get("seed") ? Number(formData.get("seed")) : undefined;

  const clamp = (v: number | undefined, min: number, max: number) =>
    v != null && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;

  const uploadSamplingParams = {
    temperature: clamp(rawTemp, 0, 2),
    topP: clamp(rawTopP, 0, 1),
    minP: clamp(rawMinP, 0, 1),
    repeatPenalty: clamp(rawRepeat, 0, 3),
    seed: rawSeed != null && Number.isInteger(rawSeed) ? rawSeed : undefined,
  };

  if (!message || typeof message !== "string" || !message.trim()) {
    return c.json({ error: "message is required" }, 400);
  }
  if (!conversationId || typeof conversationId !== "string") {
    return c.json({ error: "conversationId is required" }, 400);
  }
  if (!file || !(file instanceof File)) {
    return c.json({ error: "file is required" }, 400);
  }

  // Validate file type
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return c.json(
      { error: `Unsupported file type: ${file.type}. Allowed: ${[...ALLOWED_MIME_TYPES].join(", ")}` },
      400
    );
  }

  // Validate file size
  if (file.size > MAX_FILE_SIZE) {
    return c.json(
      { error: `File too large: ${(file.size / 1024 / 1024).toFixed(1)}MB. Max: 10MB` },
      400
    );
  }

  // Parse and validate history if provided (same schema as JSON route)
  let history: ChatMessage[] | undefined;
  if (historyRaw) {
    try {
      const parsed = JSON.parse(historyRaw);
      const historySchema = z.array(
        z.object({
          role: z.enum(["user", "assistant", "tool"]),
          content: z.string().nullable(),
          tool_calls: z.any().optional(),
          tool_call_id: z.string().optional(),
        })
      ).max(200);
      const result = historySchema.safeParse(parsed);
      if (!result.success) {
        return c.json({ error: "Invalid history format", details: result.error.flatten() }, 400);
      }
      history = result.data;
    } catch {
      return c.json({ error: "Invalid history JSON" }, 400);
    }
  }

  // Base64 encode the file
  const arrayBuffer = await file.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  const dataUrl = `data:${file.type};base64,${base64}`;

  // Build multi-part content (OpenAI vision format)
  const userContent: ContentPart[] = [
    { type: "text", text: message },
    { type: "image_url", image_url: { url: dataUrl } },
  ];

  const conv = getConversation(conversationId);
  const session = getSessionState(conversationId, conv?.cwd);

  if (!session.hasTask()) {
    session.setTask(message.slice(0, 100));
  }

  const tools = selectTools(message);
  const repomap = isCodeRelated(message)
    ? await repomapService.generate(session.cwd)
    : "";

  let sshContext: string | undefined;
  const scrollback = ptyManager.getScrollback(conversationId, 100);
  if (scrollback) {
    const sshSession = detectSSHSessions(scrollback);
    if (sshSession) {
      sshContext = buildSSHContext(sshSession);
    }
  }

  // Resolve model preset and provider config (same as /chat)
  const presetUpload = (model ? findPreset(model) : null) ?? getActivePreset();
  if (presetUpload?.remote && !resolveApiKey(presetUpload)) {
    return c.json({ error: "Remote model API key not configured" }, 400);
  }
  const remoteConfigUpload = resolveRemoteConfig(presetUpload);

  const nativeToolsUpload = await useNativeToolCalling(presetUpload);
  const systemPrompt = buildSystemPrompt({
    cwd: session.cwd,
    tools,
    sessionState: session.serialize() || undefined,
    repomap: repomap || undefined,
    sshContext,
    model: remoteConfigUpload?.modelId ?? model ?? undefined,
    nativeToolCalling: nativeToolsUpload,
  });

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...(history ?? []),
    { role: "user", content: userContent },
  ];

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      try {
      let currentMessages = [...messages];
      let maxRounds = 10;
      let streamClosed = false;
      const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
      let totalContentChars = 0;

      const writeSSE = async (data: string) => {
        if (streamClosed) return;
        try {
          await stream.writeSSE({ data });
        } catch {
          streamClosed = true;
        }
      };

      await writeSSE(JSON.stringify({
        type: "tools",
        names: tools.map((t) => t.name),
      }));
      if (streamClosed) return;

      while (maxRounds-- > 0 && !streamClosed) {
        // Smart trim: embedding-based relevance scoring + optional summarization.
        // Falls back to basic oldest-first trimming if melmbox is unreachable.
        try {
          currentMessages = await smartTrimMessages(currentMessages, getPromptBudget(presetUpload), message);
        } catch (trimErr) {
          console.warn(`[smartTrim] Failed, using untrimmed: ${(trimErr as Error).message}`);
        }

        let llmResponse: Response;
        try {
          llmResponse = await streamChatCompletion({
            messages: currentMessages,
            model: remoteConfigUpload?.modelId ?? model ?? undefined,
            tools,
            nativeToolCalling: nativeToolsUpload,
            baseUrl: remoteConfigUpload?.baseUrl,
            authHeader: remoteConfigUpload?.authHeader,
            ...uploadSamplingParams,
          });
        } catch (err) {
          // Auto-fallback: if remote failed with rate limit or 5xx and local is running
          if (
            remoteConfigUpload &&
            err instanceof LLMError &&
            (err.isRateLimit || err.status >= 500) &&
            llamaManager.status === "running"
          ) {
            console.warn(`[chat/upload] Remote failed (${err.status}), falling back to local`);
            await writeSSE(JSON.stringify({
              type: "fallback",
              from: remoteConfigUpload.modelId,
              reason: err.isRateLimit ? "rate_limit" : `error_${err.status}`,
              retryAfter: err.retryAfter,
            }));
            const localNativeTools = await llamaManager.supportsNativeTools();
            // Rebuild system prompt for local model's tool calling mode
            const fallbackPrompt = buildSystemPrompt({
              cwd: session.cwd,
              tools,
              sessionState: session.serialize() || undefined,
              repomap: repomap || undefined,
              sshContext,
              model: model ?? undefined,
              nativeToolCalling: localNativeTools,
            });
            currentMessages[0] = { role: "system", content: fallbackPrompt };
            try {
              llmResponse = await streamChatCompletion({
                messages: currentMessages,
                model: model ?? undefined,
                tools,
                nativeToolCalling: localNativeTools,
                ...uploadSamplingParams,
              });
            } catch (localErr) {
              const localMsg = localErr instanceof Error ? localErr.message : String(localErr);
              console.error("Local fallback also failed:", localMsg);
              await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
              await writeSSE("[DONE]");
              return;
            }
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            console.error("LLM request failed:", msg);
            if (err instanceof LLMError && err.isRateLimit) {
              await writeSSE(JSON.stringify({
                type: "rate_limit",
                error: msg,
                retryAfter: err.retryAfter,
              }));
            } else {
              await writeSSE(JSON.stringify({ type: "error", error: msg }));
            }
            await writeSSE("[DONE]");
            return;
          }
        }

        if (!llmResponse.body) {
          await writeSSE(JSON.stringify({ type: "error", error: "No response body from LLM" }));
          await writeSSE("[DONE]");
          return;
        }

        const interceptor = new StreamInterceptor();
        const reader = llmResponse.body.getReader();
        const decoder = new TextDecoder();
        const sseBuffer = new SSELineBuffer();
        let assistantContent = "";
        let hasToolCalls = false;
        let roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;

        try {
          while (true) {
            const { done, value } = await reader.read();

            const sseDataItems = done
              ? sseBuffer.flush()
              : sseBuffer.feed(decoder.decode(value, { stream: true }));

            for (const dataStr of sseDataItems) {
              if (streamClosed) break;
              const result = interceptor.processChunk(dataStr);

              if (result.usage) {
                roundUsage = result.usage;
              }

              if (result.thinkingDelta) {
                await writeSSE(JSON.stringify({
                  type: "thinking",
                  content: result.thinkingDelta,
                }));
                if (streamClosed) break;
              }

              if (result.contentDelta) {
                assistantContent += result.contentDelta;
                totalContentChars += result.contentDelta.length;
                await writeSSE(JSON.stringify({
                  type: "content",
                  content: result.contentDelta,
                }));
                if (streamClosed) break;
              }

              if (result.isToolCallComplete) {
                hasToolCalls = true;
                const toolCalls = interceptor.flushToolCalls();

                await writeSSE(JSON.stringify({
                  type: "tool_calls",
                  calls: toolCalls.map((t) => ({
                    id: t.id,
                    name: t.name,
                    arguments: t.arguments,
                  })),
                }));
                if (streamClosed) break;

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

                for (const tc of toolCalls) {
                  // Notify frontend that tool execution is starting
                  await writeSSE(JSON.stringify({
                    type: "tool_executing",
                    tool_call_id: tc.id,
                    name: tc.name,
                  }));

                  const toolResult = await executeTool(conversationId, tc);
                  const charLimit = DISCOVERY_TOOLS.has(tc.name)
                    ? MAX_DISCOVERY_RESULT_CHARS
                    : MAX_TOOL_RESULT_CHARS;
                  currentMessages.push({
                    role: "tool",
                    content: truncateContent(toolResult.content, charLimit),
                    tool_call_id: tc.id,
                  });
                  await writeSSE(JSON.stringify({
                    type: "tool_result",
                    tool_call_id: tc.id,
                    result: toolResult,
                  }));
                  if (streamClosed) break;
                }

                assistantContent = "";
              }

              if (result.isDone && !hasToolCalls) {
                if (roundUsage) {
                  accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
                  accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
                  accumulatedUsage.total_tokens += roundUsage.total_tokens;
                }
                if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
                  accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
                  accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
                }
                if (accumulatedUsage.total_tokens > 0) {
                  await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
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

        if (roundUsage) {
          accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
          accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
          accumulatedUsage.total_tokens += roundUsage.total_tokens;
        }

        if (!hasToolCalls) {
          if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
            accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
            accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
          }
          if (accumulatedUsage.total_tokens > 0) {
            await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
          }
          await writeSSE("[DONE]");
          return;
        }

        hasToolCalls = false;
      }

      if (accumulatedUsage.total_tokens === 0 && totalContentChars > 0) {
        accumulatedUsage.completion_tokens = Math.ceil(totalContentChars / 4);
        accumulatedUsage.total_tokens = accumulatedUsage.completion_tokens;
      }
      if (accumulatedUsage.total_tokens > 0) {
        await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
      }
      await writeSSE("[DONE]");
      } finally {
        releaseLock();
      }
    });
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown error";
    console.error(`Chat upload error for conversation ${conversationId}:`, errorMsg);
    return c.json({ error: errorMsg }, 502);
  }
});

export { chatRoutes };
