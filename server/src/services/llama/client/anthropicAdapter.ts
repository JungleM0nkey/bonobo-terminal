/**
 * anthropicAdapter — Anthropic Messages API as a translator behind the
 * OpenAI-shaped `streamChatCompletion()` contract.
 *
 * The rest of the pipeline (chat orchestrator, round runner, tool
 * batch runner, StreamInterceptor) speaks OpenAI exclusively. This file
 * is the single seam where we:
 *
 *   1. Convert an OpenAI-shaped `ChatCompletionOptions` into an Anthropic
 *      `POST /v1/messages` body (system extracted, tool roles re-shaped
 *      into tool_result content blocks, vision parts re-encoded, extended
 *      thinking + prompt caching applied).
 *
 *   2. Pipe the Anthropic SSE response through `translateAnthropicStream()`,
 *      which re-emits each Anthropic event as an OpenAI-shaped
 *      `data: {choices:[{delta:...}]}\n\n` line. The existing
 *      `StreamInterceptor.processChunk()` then consumes it unchanged.
 *
 * Anthropic's `thinking_delta` is mapped onto OpenAI's
 * `delta.reasoning_content` field (already handled by `StreamInterceptor`
 * for DeepSeek / Kimi), so extended thinking surfaces in the
 * `thinking` SSE event with zero changes outside this file.
 *
 * Conversion rules:
 *   - `messages[0].role === "system"`  →  top-level `system` (string).
 *   - `role: "tool"` (OpenAI tool_call_id)  →  `role: "user"` with
 *     `[{type:"tool_result", tool_use_id, content}]`. Consecutive tool
 *     results are collapsed into a single user message (Anthropic
 *     requirement).
 *   - `assistant.tool_calls[]` (OpenAI)  →  assistant content blocks
 *     `[{type:"tool_use", id, name, input}, ...]`. If the assistant
 *     message also has text content, it goes first as a `text` block.
 *   - `image_url` content parts  →  `{type:"image", source:{type:"base64",
 *     media_type, data}}` (strip `data:image/...;base64,` prefix).
 *   - Tools: `{name, description, input_schema: parameters}` — no
 *     `type:"function"` wrapper.
 *   - Extended thinking: top-level `thinking: {type:"enabled",
 *     budget_tokens}` when `opts.thinkingBudget > 0` and
 *     `!opts.disableThinking`.
 *   - Prompt caching: `cache_control: {type:"ephemeral"}` injected on
 *     the system block + the last tool definition (the two largest
 *     stable prefixes). Disabled via `ANTHROPIC_DISABLE_CACHING=1`.
 *
 * Anthropic SSE events translated:
 *   message_start                       →  (record input_tokens)
 *   content_block_start (text)          →  (open text block at index)
 *   content_block_start (tool_use)      →  emit tool_calls[index]={id,name,arguments:""}
 *   content_block_start (thinking)      →  (open thinking block)
 *   content_block_delta text_delta      →  emit delta.content
 *   content_block_delta input_json_delta→  emit tool_calls[idx].function.arguments += partial_json
 *   content_block_delta thinking_delta  →  emit delta.reasoning_content
 *   content_block_stop                  →  (close block)
 *   message_delta {stop_reason}         →  record stop_reason + output_tokens
 *   message_stop                        →  emit finish_reason + usage chunk + [DONE]
 *
 * Tool-call indexes: Anthropic uses per-block indexes (`content_block.index`)
 * that span ALL block types in a single message. We re-index tool_use
 * blocks to OpenAI's `tool_calls[].index` (0, 1, 2…) so the
 * `StreamInterceptor.pendingToolCalls` Map (keyed by index) accumulates
 * partial arguments correctly across `input_json_delta` events.
 */

import type {
  ChatMessage,
  ContentPart,
  ToolDefinition,
} from "../../../types/index.js";
import { createLogger } from "../../../utils/logger.js";
import { LLMError } from "./llmService.js";

const log = createLogger("anthropic");

const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_BETA_PROMPT_CACHING = "prompt-caching-2024-07-31";
const ANTHROPIC_BETA_INTERLEAVED_THINKING = "interleaved-thinking-2025-05-14";

// Options shape — kept narrow on purpose. Mirrors the subset of
// `ChatCompletionOptions` (in llmService.ts) the adapter actually uses,
// so adding fields elsewhere doesn't accidentally trip the adapter into
// passing OpenAI-only sampling params through.
export interface AnthropicAdapterOptions {
  messages: ChatMessage[];
  model: string;
  authHeader: string; // "Bearer sk-ant-…" — the Bearer prefix is stripped
  tools?: ToolDefinition[];
  nativeToolCalling?: boolean;
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  /** Extended-thinking budget in tokens. Triggers `thinking: {type:"enabled"}`. */
  thinkingBudget?: number;
  /** Suppress thinking for this round (e.g. tool-result follow-up). */
  disableThinking?: boolean;
  signal?: AbortSignal;
}

// ─────────────────────────────────────────────────────────────────────
// Anthropic wire types — only the fields we generate or consume.
// ─────────────────────────────────────────────────────────────────────

interface AnthropicTextBlock {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
}

interface AnthropicImageBlock {
  type: "image";
  source: {
    type: "base64";
    media_type: string;
    data: string;
  };
}

interface AnthropicToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
}

interface AnthropicToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
}

type AnthropicContentBlock =
  | AnthropicTextBlock
  | AnthropicImageBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock;

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  cache_control?: { type: "ephemeral" };
}

interface AnthropicSystemBlock {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
}

interface AnthropicRequestBody {
  model: string;
  max_tokens: number;
  messages: AnthropicMessage[];
  system?: string | AnthropicSystemBlock[];
  tools?: AnthropicTool[];
  temperature?: number;
  top_p?: number;
  top_k?: number;
  thinking?: { type: "enabled"; budget_tokens: number };
  stream: true;
}

// ─────────────────────────────────────────────────────────────────────
// Public entry point
// ─────────────────────────────────────────────────────────────────────

/** Detect whether a request is Anthropic-bound from its baseUrl. */
export function isAnthropicBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const host = new URL(baseUrl).hostname;
    return host === "api.anthropic.com" || host.endsWith(".anthropic.com");
  } catch {
    return false;
  }
}

/**
 * Translate an OpenAI-shaped chat completion request into the Anthropic
 * Messages API, then return a synthetic `Response` whose body is an
 * OpenAI-shaped SSE stream. The existing `StreamInterceptor` consumes the
 * returned body without modification.
 */
export async function streamAnthropicChatCompletion(
  opts: AnthropicAdapterOptions,
): Promise<Response> {
  const body = buildAnthropicRequest(opts);
  const apiKey = extractApiKey(opts.authHeader);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
    Accept: "text/event-stream",
  };

  const betas: string[] = [];
  if (!cachingDisabled()) betas.push(ANTHROPIC_BETA_PROMPT_CACHING);
  if (body.thinking) betas.push(ANTHROPIC_BETA_INTERLEAVED_THINKING);
  if (betas.length > 0) headers["anthropic-beta"] = betas.join(",");

  const upstream = await fetch(ANTHROPIC_MESSAGES_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!upstream.ok) {
    const text = await upstream.text();
    const retryAfter = parseRetryAfter(upstream);
    log.error(
      `Anthropic API error ${upstream.status}: ${text.slice(0, 500)}`,
    );
    throw new LLMError({
      message: `Remote API error (${upstream.status}): ${extractErrorMessage(text)}`,
      status: upstream.status,
      retryAfter,
      isRemote: true,
    });
  }

  if (!upstream.body) {
    throw new LLMError({
      message: "Anthropic API returned empty response body",
      status: 500,
      isRemote: true,
    });
  }

  const openaiSseStream = translateAnthropicStream(
    upstream.body as ReadableStream<Uint8Array>,
    opts.model,
  );
  return new Response(openaiSseStream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

// ─────────────────────────────────────────────────────────────────────
// Request building
// ─────────────────────────────────────────────────────────────────────

export function buildAnthropicRequest(
  opts: AnthropicAdapterOptions,
): AnthropicRequestBody {
  const { systemBlocks, messages } = convertMessages(opts.messages);
  const tools = convertTools(opts.tools);

  const body: AnthropicRequestBody = {
    model: opts.model,
    // Anthropic REQUIRES max_tokens. Default mirrors llmService's 4096.
    max_tokens: opts.maxTokens ?? 4096,
    messages,
    stream: true,
  };

  if (systemBlocks.length > 0) {
    // Prefer string form for the simple (single-block, no cache) case to
    // stay maximally compatible with older Anthropic API behaviour;
    // upgrade to block array when caching is in play.
    const singlePlainBlock =
      systemBlocks.length === 1 && !systemBlocks[0].cache_control;
    body.system = singlePlainBlock
      ? systemBlocks[0].text
      : systemBlocks;
  }

  if (tools && tools.length > 0) {
    body.tools = tools;
  }

  if (typeof opts.temperature === "number") body.temperature = opts.temperature;
  if (typeof opts.topP === "number") body.top_p = opts.topP;
  if (typeof opts.topK === "number") body.top_k = opts.topK;

  // Extended thinking. Anthropic requires `budget_tokens >= 1024` and
  // `budget_tokens < max_tokens`. Clamp rather than throw to keep the
  // adapter from blocking otherwise-valid rounds.
  if (
    !opts.disableThinking &&
    typeof opts.thinkingBudget === "number" &&
    opts.thinkingBudget >= 1024
  ) {
    const budget = Math.min(opts.thinkingBudget, body.max_tokens - 1);
    if (budget >= 1024) {
      body.thinking = { type: "enabled", budget_tokens: budget };
      // Anthropic requires temperature: 1 when thinking is enabled; force.
      body.temperature = 1;
      // top_p / top_k are also disallowed alongside thinking — drop them.
      delete body.top_p;
      delete body.top_k;
    }
  }

  return body;
}

// ─────────────────────────────────────────────────────────────────────
// Message conversion
// ─────────────────────────────────────────────────────────────────────

interface MessageConversionResult {
  systemBlocks: AnthropicSystemBlock[];
  messages: AnthropicMessage[];
}

/**
 * Walk the OpenAI message array and produce Anthropic-shape system + messages.
 *
 * - All `role:"system"` messages are concatenated (with double-newline
 *   separators) into a single system string. In practice there's only
 *   the one at `messages[0]`, but `conversationCompactor.ts` can inject
 *   summary turns and we defensively handle additional system messages.
 * - Consecutive `role:"tool"` messages are collapsed into ONE user message
 *   carrying all the matching `tool_result` blocks (Anthropic requires
 *   this grouping immediately after the assistant turn that emitted the
 *   `tool_use` blocks).
 * - `assistant` messages with `tool_calls[]` become assistant content
 *   block arrays. Free text (if any) goes first as a `text` block, then
 *   each tool call becomes a `tool_use` block. `function.arguments` is
 *   JSON-parsed; if parsing fails the raw string is wrapped in `{ _raw }`.
 * - Image parts are re-shaped from `image_url{url:"data:…base64,…"}` to
 *   `{type:"image", source:{type:"base64", media_type, data}}`.
 */
function convertMessages(rawMessages: ChatMessage[]): MessageConversionResult {
  const systemBlocks: AnthropicSystemBlock[] = [];
  const out: AnthropicMessage[] = [];

  let pendingToolResults: AnthropicToolResultBlock[] = [];
  const flushToolResults = () => {
    if (pendingToolResults.length === 0) return;
    out.push({ role: "user", content: pendingToolResults });
    pendingToolResults = [];
  };

  const systemParts: string[] = [];

  for (const msg of rawMessages) {
    if (msg.role === "system") {
      flushToolResults();
      const text = stringifyContent(msg.content);
      if (text) systemParts.push(text);
      continue;
    }

    if (msg.role === "tool") {
      const toolUseId = (msg as { tool_call_id?: string }).tool_call_id ?? "";
      const content = stringifyContent(msg.content);
      pendingToolResults.push({
        type: "tool_result",
        tool_use_id: toolUseId,
        content,
      });
      continue;
    }

    // Any non-tool, non-system message terminates the tool-result run.
    flushToolResults();

    if (msg.role === "assistant") {
      const blocks: AnthropicContentBlock[] = [];
      const text = stringifyContent(msg.content);
      if (text) blocks.push({ type: "text", text });

      const toolCalls = (msg as {
        tool_calls?: Array<{
          id: string;
          function: { name: string; arguments: string };
        }>;
      }).tool_calls;

      if (toolCalls && toolCalls.length > 0) {
        for (const tc of toolCalls) {
          let input: unknown = {};
          try {
            input = JSON.parse(tc.function.arguments || "{}");
          } catch {
            input = { _raw: tc.function.arguments };
          }
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.function.name,
            input,
          });
        }
      }

      // An assistant message with neither text nor tool_calls produces an
      // empty content array, which Anthropic rejects. Drop empties.
      if (blocks.length === 0) continue;
      out.push({ role: "assistant", content: blocks });
      continue;
    }

    if (msg.role === "user") {
      const blocks = convertUserContent(msg.content);
      if (blocks === null) continue; // empty
      out.push({ role: "user", content: blocks });
      continue;
    }
  }

  // Drain any trailing tool_results (rare — the last message in `messages`
  // is normally the assistant about to be inferenced).
  flushToolResults();

  if (systemParts.length > 0) {
    const text = systemParts.join("\n\n");
    const block: AnthropicSystemBlock = { type: "text", text };
    if (!cachingDisabled()) block.cache_control = { type: "ephemeral" };
    systemBlocks.push(block);
  }

  return { systemBlocks, messages: out };
}

/**
 * Convert a user message's `content` field into Anthropic content blocks.
 * Returns null when the message has no meaningful content (empty string,
 * empty array) so the caller can skip it.
 */
function convertUserContent(
  content: ChatMessage["content"],
): string | AnthropicContentBlock[] | null {
  if (content == null) return null;

  if (typeof content === "string") {
    return content.length > 0 ? content : null;
  }

  // Array of content parts (text + images, OpenAI vision shape).
  if (!Array.isArray(content)) return null;

  const blocks: AnthropicContentBlock[] = [];
  for (const part of content) {
    const block = convertContentPart(part);
    if (block) blocks.push(block);
  }
  return blocks.length > 0 ? blocks : null;
}

function convertContentPart(part: ContentPart): AnthropicContentBlock | null {
  if (!part || typeof part !== "object") return null;

  if (part.type === "text") {
    const text = (part as { text?: string }).text ?? "";
    if (!text) return null;
    return { type: "text", text };
  }

  if (part.type === "image_url") {
    const url = (part as { image_url?: { url?: string } }).image_url?.url;
    if (typeof url !== "string") return null;
    const parsed = parseDataUrl(url);
    if (!parsed) return null;
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: parsed.mediaType,
        data: parsed.data,
      },
    };
  }

  return null;
}

function parseDataUrl(
  url: string,
): { mediaType: string; data: string } | null {
  // Accept `data:image/jpeg;base64,<data>` (and any other media-type variant).
  const match = /^data:([^;,]+)(?:;[^,]+)?;base64,(.+)$/i.exec(url);
  if (!match) return null;
  return { mediaType: match[1], data: match[2] };
}

function stringifyContent(content: ChatMessage["content"]): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const p of content) {
    if (p && typeof p === "object" && p.type === "text") {
      const t = (p as { text?: string }).text;
      if (typeof t === "string") parts.push(t);
    }
  }
  return parts.join("");
}

// ─────────────────────────────────────────────────────────────────────
// Tool conversion
// ─────────────────────────────────────────────────────────────────────

function convertTools(
  tools: ToolDefinition[] | undefined,
): AnthropicTool[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  const out: AnthropicTool[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
  // Cache the trailing edge of the tools array — Anthropic caches everything
  // BEFORE the last `cache_control` marker, so putting it on the final tool
  // covers the entire (large, stable) tool block.
  if (!cachingDisabled() && out.length > 0) {
    out[out.length - 1].cache_control = { type: "ephemeral" };
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────
// SSE translation — Anthropic events → OpenAI-shaped SSE lines
// ─────────────────────────────────────────────────────────────────────

interface SSEFrame {
  event: string;
  data: string;
}

interface BlockState {
  /** Block type from `content_block_start.content_block.type`. */
  blockType: "text" | "tool_use" | "thinking";
  /** OpenAI tool_calls[].index, assigned only for `tool_use` blocks. */
  toolCallIndex?: number;
}

/**
 * Stateful SSE frame buffer. Yields complete `event: <name>\ndata: <json>\n\n`
 * frames as `{ event, data }` records, holding any trailing partial frame
 * across `feed()` calls. Mirrors `utils/sseLineBuffer.ts` but emits frames
 * rather than bare `data:` payloads — Anthropic's protocol carries the
 * event name out-of-band.
 */
class AnthropicSseFrameBuffer {
  private partial = "";

  feed(chunk: string): SSEFrame[] {
    this.partial += chunk;
    const frames: SSEFrame[] = [];
    let cursor = 0;
    while (cursor < this.partial.length) {
      const end = this.partial.indexOf("\n\n", cursor);
      if (end === -1) break;
      const frame = parseFrame(this.partial.slice(cursor, end));
      if (frame) frames.push(frame);
      cursor = end + 2;
    }
    this.partial = this.partial.slice(cursor);
    return frames;
  }

  flush(): SSEFrame[] {
    if (!this.partial) return [];
    const last = this.partial;
    this.partial = "";
    const frame = parseFrame(last);
    return frame ? [frame] : [];
  }
}

function parseFrame(raw: string): SSEFrame | null {
  let event: string | undefined;
  let data: string | undefined;
  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) {
      const v = line.slice(5).trim();
      data = data ? data + v : v;
    }
  }
  if (event == null || data == null) return null;
  return { event, data };
}

/**
 * Read an Anthropic SSE stream and emit OpenAI-shaped SSE lines on the
 * output stream. The output is bytes (Uint8Array) ready to be assigned to
 * a `Response.body`.
 */
export function translateAnthropicStream(
  anthropicBody: ReadableStream<Uint8Array>,
  modelId: string,
): ReadableStream<Uint8Array> {
  const reader = anthropicBody.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const buffer = new AnthropicSseFrameBuffer();

  // Per-block-index state (Anthropic per-block index, NOT OpenAI tool index).
  const blocks = new Map<number, BlockState>();
  let nextToolCallIndex = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let cacheCreationTokens = 0;
  let cacheReadTokens = 0;
  let stopReason: string | null = null;

  const handlerCtx: EventHandlerContext = {
    modelId,
    blocks,
    nextToolCallIndex: () => nextToolCallIndex++,
    onUsage: (input, output, cacheCreate, cacheRead) => {
      if (input != null) promptTokens = input;
      if (output != null) completionTokens = output;
      if (cacheCreate != null) cacheCreationTokens = cacheCreate;
      if (cacheRead != null) cacheReadTokens = cacheRead;
    },
    onStopReason: (r) => {
      stopReason = r;
    },
  };

  const emit = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    frames: SSEFrame[],
  ): void => {
    for (const frame of frames) {
      const lines = handleAnthropicEvent(frame, handlerCtx);
      for (const line of lines) controller.enqueue(encoder.encode(line));
    }
  };

  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          emit(controller, buffer.flush());
          // Emit a final usage chunk + finish_reason chunk + [DONE].
          const finishReason =
            stopReason === "tool_use" ? "tool_calls" : "stop";
          controller.enqueue(
            encoder.encode(
              sseLine({
                id: "anthropic_final",
                object: "chat.completion.chunk",
                model: modelId,
                choices: [
                  { index: 0, delta: {}, finish_reason: finishReason },
                ],
                usage: {
                  prompt_tokens:
                    promptTokens + cacheReadTokens + cacheCreationTokens,
                  completion_tokens: completionTokens,
                  total_tokens:
                    promptTokens +
                    cacheReadTokens +
                    cacheCreationTokens +
                    completionTokens,
                },
              }),
            ),
          );
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
          return;
        }

        emit(controller, buffer.feed(decoder.decode(value, { stream: true })));
      } catch (err) {
        // Release the upstream socket promptly on error — controller.error()
        // alone does NOT cancel the reader, so the underlying TCP connection
        // can linger until GC for hangs/overloads. Cancel first, then error.
        await reader.cancel().catch(() => {});
        controller.error(err);
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

interface EventHandlerContext {
  modelId: string;
  blocks: Map<number, BlockState>;
  nextToolCallIndex: () => number;
  onUsage: (
    input: number | null,
    output: number | null,
    cacheCreate: number | null,
    cacheRead: number | null,
  ) => void;
  onStopReason: (reason: string) => void;
}

function handleAnthropicEvent(
  ev: SSEFrame,
  ctx: EventHandlerContext,
): string[] {
  let payload: unknown;
  try {
    payload = JSON.parse(ev.data);
  } catch {
    return [];
  }
  if (!payload || typeof payload !== "object") return [];
  const p = payload as Record<string, unknown>;

  switch (ev.event) {
    case "message_start":
      return handleMessageStart(p, ctx);
    case "content_block_start":
      return handleContentBlockStart(p, ctx);
    case "content_block_delta":
      return handleContentBlockDelta(p, ctx);
    case "content_block_stop":
      return [];
    case "message_delta":
      return handleMessageDelta(p, ctx);
    case "message_stop":
      return [];
    case "ping":
      return [];
    case "error":
      return handleError(p, ctx);
    default:
      return [];
  }
}

function handleMessageStart(
  p: Record<string, unknown>,
  ctx: EventHandlerContext,
): string[] {
  const message = (p.message ?? {}) as Record<string, unknown>;
  const usage = (message.usage ?? {}) as Record<string, unknown>;
  ctx.onUsage(
    typeof usage.input_tokens === "number" ? usage.input_tokens : null,
    typeof usage.output_tokens === "number" ? usage.output_tokens : 0,
    typeof usage.cache_creation_input_tokens === "number"
      ? usage.cache_creation_input_tokens
      : null,
    typeof usage.cache_read_input_tokens === "number"
      ? usage.cache_read_input_tokens
      : null,
  );
  return [];
}

function handleContentBlockStart(
  p: Record<string, unknown>,
  ctx: EventHandlerContext,
): string[] {
  const index = typeof p.index === "number" ? p.index : 0;
  const block = (p.content_block ?? {}) as Record<string, unknown>;
  const blockType = block.type;

  if (blockType === "text") {
    ctx.blocks.set(index, { blockType: "text" });
    return [];
  }

  if (blockType === "thinking") {
    ctx.blocks.set(index, { blockType: "thinking" });
    return [];
  }

  if (blockType === "tool_use") {
    const id = typeof block.id === "string" ? block.id : `call_${index}`;
    const name = typeof block.name === "string" ? block.name : "";
    const toolCallIndex = ctx.nextToolCallIndex();
    ctx.blocks.set(index, { blockType: "tool_use", toolCallIndex });
    // Open the OpenAI tool_call with empty arguments so the interceptor
    // can begin accumulating partial_json deltas.
    return [
      sseLine({
        id: "anthropic_chunk",
        object: "chat.completion.chunk",
        model: ctx.modelId,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: toolCallIndex,
                  id,
                  type: "function",
                  function: { name, arguments: "" },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      }),
    ];
  }

  return [];
}

function handleContentBlockDelta(
  p: Record<string, unknown>,
  ctx: EventHandlerContext,
): string[] {
  const index = typeof p.index === "number" ? p.index : 0;
  const delta = (p.delta ?? {}) as Record<string, unknown>;
  const state = ctx.blocks.get(index);
  if (!state) return [];

  if (delta.type === "text_delta" && typeof delta.text === "string") {
    return [
      sseLine({
        id: "anthropic_chunk",
        object: "chat.completion.chunk",
        model: ctx.modelId,
        choices: [
          {
            index: 0,
            delta: { content: delta.text },
            finish_reason: null,
          },
        ],
      }),
    ];
  }

  if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
    // Map onto `reasoning_content` — StreamInterceptor.processChunk reads
    // this field for DeepSeek/Kimi-style thinking and routes it to
    // `onThinkingDelta`. No interceptor changes needed.
    return [
      sseLine({
        id: "anthropic_chunk",
        object: "chat.completion.chunk",
        model: ctx.modelId,
        choices: [
          {
            index: 0,
            delta: { reasoning_content: delta.thinking },
            finish_reason: null,
          },
        ],
      }),
    ];
  }

  if (
    delta.type === "input_json_delta" &&
    typeof delta.partial_json === "string" &&
    state.blockType === "tool_use" &&
    state.toolCallIndex != null
  ) {
    return [
      sseLine({
        id: "anthropic_chunk",
        object: "chat.completion.chunk",
        model: ctx.modelId,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: state.toolCallIndex,
                  function: { arguments: delta.partial_json },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      }),
    ];
  }

  return [];
}

function handleMessageDelta(
  p: Record<string, unknown>,
  ctx: EventHandlerContext,
): string[] {
  const delta = (p.delta ?? {}) as Record<string, unknown>;
  const usage = (p.usage ?? {}) as Record<string, unknown>;
  if (typeof usage.output_tokens === "number") {
    ctx.onUsage(null, usage.output_tokens, null, null);
  }
  if (typeof delta.stop_reason === "string") {
    ctx.onStopReason(delta.stop_reason);
  }
  return [];
}

function handleError(
  p: Record<string, unknown>,
  ctx: EventHandlerContext,
): string[] {
  const err = (p.error ?? {}) as Record<string, unknown>;
  const message =
    typeof err.message === "string" ? err.message : "Anthropic stream error";
  log.error(`Anthropic mid-stream error: ${message}`);
  ctx.onStopReason("error");
  return [
    sseLine({
      id: "anthropic_chunk",
      object: "chat.completion.chunk",
      model: ctx.modelId,
      choices: [
        {
          index: 0,
          delta: { content: `\n\n*[Anthropic stream error: ${message}]*` },
          finish_reason: null,
        },
      ],
    }),
  ];
}

// ─────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────

function sseLine(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function extractApiKey(authHeader: string): string {
  // Accept either `Bearer sk-ant-…` (the format `resolveRemoteConfig`
  // produces) or a bare key.
  return authHeader.replace(/^Bearer\s+/i, "").trim();
}

function parseRetryAfter(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) {
    // Anthropic also exposes `anthropic-ratelimit-requests-reset` as ISO 8601.
    const reset = response.headers.get("anthropic-ratelimit-requests-reset");
    if (reset) {
      const ts = Date.parse(reset);
      if (Number.isFinite(ts)) {
        const seconds = Math.max(0, Math.ceil((ts - Date.now()) / 1000));
        return seconds;
      }
    }
    return null;
  }
  const seconds = parseInt(header, 10);
  return Number.isFinite(seconds) ? seconds : null;
}

function extractErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body);
    const msg = parsed?.error?.message;
    if (typeof msg === "string") return msg.slice(0, 400);
  } catch {
    // not JSON
  }
  return body.slice(0, 400);
}

function cachingDisabled(): boolean {
  const v = process.env.ANTHROPIC_DISABLE_CACHING;
  return v === "1" || v === "true";
}
