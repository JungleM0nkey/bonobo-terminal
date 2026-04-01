/**
 * Shared SSE streaming client for benchmark runners.
 *
 * Implements OpenAI-compatible SSE streaming with:
 * - Native tool_calls delta accumulation
 * - XML <tool_call> tag parsing (opt-in via `parseXmlToolCalls`)
 * - Thinking block detection (<think> tags + reasoning_content)
 * - Usage token extraction
 * - AbortSignal support
 *
 * Used by both `streaming-benchmark.ts` (E2E model benchmark) and
 * `benchmarkRunner.ts` (native vs XML tool mode benchmark).
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SSEChunk {
  id?: string;
  object?: string;
  choices?: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string;
      reasoning_content?: string;
      tool_calls?: unknown[];
    };
    finish_reason: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export interface StreamChatOpts {
  /** LLM server base URL (e.g. "http://localhost:8080"). */
  baseUrl: string;
  messages: Array<{ role: string; content: string }>;
  tools?: Array<{
    type: string;
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /**
   * When true, parse XML `<tool_call>` blocks from content text.
   * Required for XML-injected tool mode. Default: false.
   */
  parseXmlToolCalls?: boolean;
}

export interface StreamChatResult {
  content: string;
  thinking: string;
  /** Word count of thinking content. */
  thinkingTokens: number;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  finishReason: string;
  toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
}

// ---------------------------------------------------------------------------
// XML tool call parsing helpers
// ---------------------------------------------------------------------------

/**
 * Parse a completed `<tool_call>` inner XML block into a name + arguments.
 *
 * Expected format:
 * ```
 * <function=tool_name>
 * <parameter=param1>value1</parameter>
 * <parameter=param2>value2</parameter>
 * </function>
 * ```
 */
export function parseToolCallXml(xml: string): {
  name: string;
  arguments: Record<string, unknown>;
} | null {
  const funcMatch = xml.match(/<function=([^>]+)>/);
  if (!funcMatch) return null;

  const name = funcMatch[1];
  const args: Record<string, string> = {};

  const paramRegex = /<parameter=([^>]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
  let match;
  while ((match = paramRegex.exec(xml)) !== null) {
    args[match[1]] = match[2].trim();
  }

  return { name, arguments: args };
}

/**
 * Check if the end of `text` is a partial start of `tag`.
 * Returns the length of the matching partial prefix, or 0 if none.
 */
export function checkPartialTag(text: string, tag: string): number {
  for (let i = 1; i < tag.length && i <= text.length; i++) {
    if (text.endsWith(tag.slice(0, i))) {
      return i;
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// SSE streaming client
// ---------------------------------------------------------------------------

export async function streamChat(opts: StreamChatOpts): Promise<StreamChatResult> {
  const body: Record<string, unknown> = {
    messages: opts.messages,
    model: "default",
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
  };
  if (opts.tools?.length) {
    body.tools = opts.tools;
  }

  const parseXml = opts.parseXmlToolCalls ?? false;

  const startTime = performance.now();
  let firstTokenTime = 0;

  const fetchOpts: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  if (opts.signal) {
    fetchOpts.signal = opts.signal;
  }

  const response = await fetch(
    `${opts.baseUrl}/v1/chat/completions`,
    fetchOpts,
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`LLM error ${response.status}: ${text.slice(0, 200)}`);
  }

  if (!response.body) throw new Error("No response body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let partial = "";
  let content = "";
  let thinking = "";
  let inThinking = false;
  let finishReason = "";
  let promptTokens = 0;
  let completionTokens = 0;
  const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];

  // XML tool call buffering state (only used when parseXml=true)
  let inToolCall = false;
  let pendingXml = "";
  let pendingPartial = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const text = partial + decoder.decode(value, { stream: true });
      const lines = text.split("\n");
      partial = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") continue;

        let chunk: SSEChunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }

        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens;
          completionTokens = chunk.usage.completion_tokens;
        }

        const choice = chunk.choices?.[0];
        if (!choice) continue;

        // Handle structured reasoning_content (--reasoning-format deepseek)
        if (choice.delta?.reasoning_content) {
          if (!firstTokenTime) firstTokenTime = performance.now();
          thinking += choice.delta.reasoning_content;
        }

        if (choice.delta?.content) {
          if (!firstTokenTime) firstTokenTime = performance.now();

          let tokenContent = choice.delta.content;

          // Parse thinking blocks (fallback for models without --reasoning-format)
          if (tokenContent.includes("<think>")) {
            inThinking = true;
            tokenContent = tokenContent.replace("<think>", "");
          }
          if (tokenContent.includes("</think>")) {
            inThinking = false;
            const parts = tokenContent.split("</think>");
            thinking += parts[0];
            tokenContent = parts.slice(1).join("");
          }

          if (inThinking) {
            thinking += tokenContent;
          } else if (parseXml) {
            // Parse XML <tool_call> tags from content — handle tags split across SSE chunks.
            // Buffer content in pendingXml, only parse when complete </tool_call> is found.
            // Prepend any partial tag bytes buffered from the previous chunk.
            let remaining = pendingPartial + tokenContent;
            pendingPartial = "";
            while (remaining.length > 0) {
              if (inToolCall) {
                const endIdx = remaining.indexOf("</tool_call>");
                if (endIdx !== -1) {
                  pendingXml += remaining.slice(0, endIdx);
                  remaining = remaining.slice(endIdx + 12); // skip </tool_call>
                  inToolCall = false;

                  // Parse the completed tool call
                  const parsed = parseToolCallXml(pendingXml);
                  if (parsed) {
                    toolCalls.push(parsed);
                  }
                  pendingXml = "";
                } else {
                  // Buffer everything — closing tag not yet received
                  pendingXml += remaining;
                  remaining = "";
                }
              } else {
                const startIdx = remaining.indexOf("<tool_call>");
                if (startIdx !== -1) {
                  content += remaining.slice(0, startIdx);
                  remaining = remaining.slice(startIdx + 11); // skip <tool_call>
                  inToolCall = true;
                  pendingXml = "";
                } else {
                  // Check for partial <tool_call> at end of chunk
                  const partialLen = checkPartialTag(remaining, "<tool_call>");
                  if (partialLen > 0) {
                    content += remaining.slice(0, remaining.length - partialLen);
                    // Store partial bytes to prepend to the next chunk
                    pendingPartial = remaining.slice(remaining.length - partialLen);
                    remaining = "";
                  } else {
                    content += remaining;
                    remaining = "";
                  }
                }
              }
            }
          } else {
            content += tokenContent;
          }
        }

        // Handle native tool_calls
        if (choice.delta?.tool_calls) {
          if (!firstTokenTime) firstTokenTime = performance.now();
          for (const tc of choice.delta.tool_calls as Array<{
            index: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>) {
            const idx = tc.index;
            while (toolCalls.length <= idx) {
              toolCalls.push({ name: "", arguments: {} });
            }
            if (tc.function?.name) toolCalls[idx].name = tc.function.name;
            if (tc.function?.arguments) {
              // Accumulate JSON args
              const existing = JSON.stringify(toolCalls[idx].arguments);
              if (existing === "{}") {
                toolCalls[idx].arguments = { _raw: tc.function.arguments };
              } else {
                const raw = (toolCalls[idx].arguments as { _raw?: string })._raw ?? "";
                toolCalls[idx].arguments = { _raw: raw + tc.function.arguments };
              }
            }
          }
        }

        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  // Flush any remaining partial tag bytes that never completed a <tool_call>
  if (pendingPartial) {
    content += pendingPartial;
    pendingPartial = "";
  }

  const endTime = performance.now();

  // Parse accumulated native tool call JSON
  for (const tc of toolCalls) {
    const raw = (tc.arguments as { _raw?: string })._raw;
    if (raw) {
      try {
        tc.arguments = JSON.parse(raw);
      } catch {
        tc.arguments = { _raw: raw };
      }
    }
  }

  const thinkingWords = thinking.trim().split(/\s+/).filter((w) => w).length;

  return {
    content: content.trim(),
    thinking: thinking.trim(),
    thinkingTokens: thinkingWords,
    ttftMs: firstTokenTime ? firstTokenTime - startTime : endTime - startTime,
    totalMs: endTime - startTime,
    promptTokens,
    completionTokens,
    finishReason,
    toolCalls,
  };
}
