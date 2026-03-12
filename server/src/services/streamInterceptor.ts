import type { SSEChunk, ToolCall, ToolResult } from "../types/index.js";

/**
 * Attempt to repair truncated JSON from incomplete LLM tool call arguments.
 *
 * Common patterns from local models (Qwen, etc.):
 * - `{"command":"ls -la ~`  → close the string and object
 * - `{"command":"ls -la ~"` → close the object
 * - `{`                     → not enough to repair, return null
 */
function repairJson(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;

  // Too little to work with
  if (trimmed.length <= 1) return null;

  // Try progressively adding closing characters
  const suffixes = ['"}', '"}', '" }', '"}', '"}'];
  // Count open braces/brackets
  let braces = 0;
  let inString = false;
  let escaped = false;
  let lastStringOpen = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === '"') {
      inString = !inString;
      lastStringOpen = inString;
      continue;
    }
    if (!inString) {
      if (ch === "{") braces++;
      else if (ch === "}") braces--;
    }
  }

  if (braces <= 0) return null; // already balanced or weird

  // Build repair suffix
  let suffix = "";
  if (inString) suffix += '"'; // close unclosed string
  for (let i = 0; i < braces; i++) suffix += "}";

  const repaired = trimmed + suffix;
  // Validate it actually parses
  try {
    JSON.parse(repaired);
    return repaired;
  } catch {
    return null;
  }
}

/**
 * Parse Qwen3.5's native tool_call XML format.
 *
 * Input (inside tool_call tags):
 *   <function=exec_command>
 *   <parameter=command>
 *   ls -la ~
 *   </parameter>
 *   </function>
 *
 * Returns { name: "exec_command", arguments: { command: "ls -la ~" } }
 */
function parseToolCallXml(xml: string): {
  name: string;
  arguments: Record<string, string>;
} | null {
  // Extract function name
  const funcMatch = xml.match(/<function=([^>]+)>/);
  if (!funcMatch) return null;

  const name = funcMatch[1];
  const args: Record<string, string> = {};

  // Extract all parameters
  const paramRegex = /<parameter=([^>]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
  let match;
  while ((match = paramRegex.exec(xml)) !== null) {
    args[match[1]] = match[2].trim();
  }

  return { name, arguments: args };
}

export interface ToolCallDelta {
  index: number;
  id: string;
  name: string;
  argumentsJson: string; // accumulated JSON string
}

export type OnToolCallFn = (toolCall: ToolCall) => Promise<ToolResult>;

/**
 * StreamInterceptor sits between the LLM's SSE stream and the frontend.
 *
 * It:
 * 1. Passes content chunks through immediately for streaming display
 * 2. Accumulates tool_call deltas across multiple SSE chunks
 * 3. When a tool call is complete (finish_reason === "tool_calls"),
 *    invokes the onToolCall callback and yields the result
 * 4. Detects and separates thinking/reasoning blocks from content
 */
export class StreamInterceptor {
  private pendingToolCalls: Map<number, ToolCallDelta> = new Map();
  private inThinking = false;
  private inToolCall = false;
  private toolCallBuffer = "";
  private toolCallIndex = 0;
  private contentBuffer = "";

  /**
   * Process a raw SSE data string from the LLM.
   *
   * Returns an object indicating what to do:
   * - contentDelta: text to forward to the client
   * - thinkingDelta: reasoning text (inside <think>...</think>)
   * - toolCallDeltas: partial tool call data being accumulated
   * - isToolCallComplete: true when tool calls are detected and stream ends
   * - isDone: true when the stream is finished (no tool calls)
   */
  processChunk(dataStr: string): ProcessResult {
    if (dataStr === "[DONE]") {
      const result: ProcessResult = {};

      // If we have pending tool calls from <tool_call> XML, signal completion
      if (this.pendingToolCalls.size > 0) {
        result.isToolCallComplete = true;
      } else {
        result.isDone = true;
        const remaining = this.contentBuffer;
        this.contentBuffer = "";
        if (remaining) result.contentDelta = remaining;
      }

      return result;
    }

    let chunk: SSEChunk;
    try {
      chunk = JSON.parse(dataStr);
    } catch {
      return {}; // skip malformed chunks
    }

    const result: ProcessResult = {};

    if (chunk.usage) {
      result.usage = chunk.usage;
    }

    const choice = chunk.choices?.[0];
    if (!choice) return result;

    // Structured reasoning_content (DeepSeek, Synthetic, etc.) — forward as thinking
    if (choice.delta?.reasoning_content) {
      result.thinkingDelta = (result.thinkingDelta ?? "") + choice.delta.reasoning_content;
    }

    // Content delta — parse thinking blocks, then tool call XML
    if (choice.delta?.content) {
      const parsed = this.parseThinkingContent(choice.delta.content);
      if (parsed.thinking) result.thinkingDelta = (result.thinkingDelta ?? "") + parsed.thinking;
      if (parsed.content) {
        // Check for <tool_call> XML in content
        const toolParsed = this.parseToolCallContent(parsed.content);
        if (toolParsed.content) result.contentDelta = toolParsed.content;
        if (toolParsed.toolCallDeltas) {
          result.toolCallDeltas = toolParsed.toolCallDeltas;
        }
      }
    }

    // Also handle structured tool_calls from the API (for compatible servers)
    if (choice.delta?.tool_calls) {
      for (const tc of choice.delta.tool_calls) {
        const existing = this.pendingToolCalls.get(tc.index);
        if (existing) {
          if (tc.function?.arguments) {
            existing.argumentsJson += tc.function.arguments;
          }
        } else {
          this.pendingToolCalls.set(tc.index, {
            index: tc.index,
            id: tc.id ?? `call_${crypto.randomUUID()}`,
            name: tc.function?.name ?? "",
            argumentsJson: tc.function?.arguments ?? "",
          });
        }
      }
      result.toolCallDeltas = Array.from(this.pendingToolCalls.values());
    }

    // Check finish reason
    if (
      choice.finish_reason === "tool_calls" ||
      choice.finish_reason === "function_call"
    ) {
      result.isToolCallComplete = true;
    } else if (choice.finish_reason === "stop" || choice.finish_reason === "length") {
      // "stop" with pending tool calls means the model used <tool_call> XML
      if (this.pendingToolCalls.size > 0) {
        result.isToolCallComplete = true;
      } else {
        result.isDone = true;
        if (choice.finish_reason === "length") {
          result.contentDelta = (result.contentDelta ?? "") +
            "\n\n*[Response truncated — max tokens reached]*";
        }
        const remaining = this.contentBuffer;
        this.contentBuffer = "";
        if (remaining) {
          result.contentDelta = (result.contentDelta ?? "") + remaining;
        }
      }
    }

    return result;
  }

  /**
   * Parse <tool_call> XML from content stream.
   *
   * Qwen3.5 emits tool calls as:
   *   <tool_call>
   *   <function=exec_command>
   *   <parameter=command>
   *   ls -la ~
   *   </parameter>
   *   </function>
   *   </tool_call>
   *
   * We buffer everything between <tool_call> and </tool_call>,
   * parse it, and convert to ToolCallDelta objects.
   */
  private parseToolCallContent(text: string): {
    content?: string;
    toolCallDeltas?: ToolCallDelta[];
  } {
    let content = "";
    let remaining = text;

    while (remaining.length > 0) {
      if (this.inToolCall) {
        // Look for </tool_call>
        const endIdx = remaining.indexOf("</tool_call>");
        if (endIdx !== -1) {
          this.toolCallBuffer += remaining.slice(0, endIdx);
          remaining = remaining.slice(endIdx + 12); // skip </tool_call>
          this.inToolCall = false;

          // Parse the completed tool call
          const parsed = parseToolCallXml(this.toolCallBuffer);
          if (parsed) {
            const idx = this.toolCallIndex++;
            this.pendingToolCalls.set(idx, {
              index: idx,
              id: `call_${crypto.randomUUID()}`,
              name: parsed.name,
              argumentsJson: JSON.stringify(parsed.arguments),
            });
          }
          this.toolCallBuffer = "";
        } else {
          // Check for partial </tool_call> at end
          const partial = this.checkPartialTag(remaining, "</tool_call>");
          if (partial > 0) {
            this.toolCallBuffer += remaining.slice(0, remaining.length - partial);
            remaining = remaining.slice(remaining.length - partial);
            // Keep remaining in a temp buffer — but for simplicity just buffer all
            this.toolCallBuffer += remaining;
            remaining = "";
          } else {
            this.toolCallBuffer += remaining;
            remaining = "";
          }
        }
      } else {
        // Look for <tool_call>
        const startIdx = remaining.indexOf("<tool_call>");
        if (startIdx !== -1) {
          content += remaining.slice(0, startIdx);
          remaining = remaining.slice(startIdx + 11); // skip <tool_call>
          this.inToolCall = true;
          this.toolCallBuffer = "";
        } else {
          // Check for partial <tool_call> at end
          const partial = this.checkPartialTag(remaining, "<tool_call>");
          if (partial > 0) {
            content += remaining.slice(0, remaining.length - partial);
            // Hold the partial tag — we need to keep it somewhere
            // Put it back in the content buffer for next round
            this.contentBuffer = remaining.slice(remaining.length - partial) + this.contentBuffer;
            remaining = "";
          } else {
            content += remaining;
            remaining = "";
          }
        }
      }
    }

    const result: { content?: string; toolCallDeltas?: ToolCallDelta[] } = {};
    if (content.trim()) result.content = content;
    if (this.pendingToolCalls.size > 0) {
      result.toolCallDeltas = Array.from(this.pendingToolCalls.values());
    }
    return result;
  }

  /**
   * Parse content for thinking blocks delimited by <think>...</think>.
   * Handles partial tags that may span multiple chunks.
   */
  private parseThinkingContent(text: string): {
    content?: string;
    thinking?: string;
  } {
    let content = "";
    let thinking = "";

    // Process character by character through the buffer
    this.contentBuffer += text;

    while (this.contentBuffer.length > 0) {
      if (this.inThinking) {
        // Look for </think>
        const endIdx = this.contentBuffer.indexOf("</think>");
        if (endIdx !== -1) {
          thinking += this.contentBuffer.slice(0, endIdx);
          this.contentBuffer = this.contentBuffer.slice(endIdx + 8);
          this.inThinking = false;
        } else {
          // Check if we might have a partial </think> at the end
          const possiblePartial = this.checkPartialTag(
            this.contentBuffer,
            "</think>"
          );
          if (possiblePartial > 0) {
            thinking += this.contentBuffer.slice(
              0,
              this.contentBuffer.length - possiblePartial
            );
            this.contentBuffer = this.contentBuffer.slice(
              this.contentBuffer.length - possiblePartial
            );
            break; // Wait for more data
          }
          thinking += this.contentBuffer;
          this.contentBuffer = "";
        }
      } else {
        // Look for <think>
        const startIdx = this.contentBuffer.indexOf("<think>");
        if (startIdx !== -1) {
          content += this.contentBuffer.slice(0, startIdx);
          this.contentBuffer = this.contentBuffer.slice(startIdx + 7);
          this.inThinking = true;
        } else {
          // Check for partial <think> at the end
          const possiblePartial = this.checkPartialTag(
            this.contentBuffer,
            "<think>"
          );
          if (possiblePartial > 0) {
            content += this.contentBuffer.slice(
              0,
              this.contentBuffer.length - possiblePartial
            );
            this.contentBuffer = this.contentBuffer.slice(
              this.contentBuffer.length - possiblePartial
            );
            break; // Wait for more data
          }
          content += this.contentBuffer;
          this.contentBuffer = "";
        }
      }
    }

    const result: { content?: string; thinking?: string } = {};
    if (content) result.content = content;
    if (thinking) result.thinking = thinking;
    return result;
  }

  /**
   * Check if the end of `text` could be the start of `tag`.
   * Returns the length of the potential partial match, or 0.
   */
  private checkPartialTag(text: string, tag: string): number {
    for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
      if (text.endsWith(tag.slice(0, len))) {
        return len;
      }
    }
    return 0;
  }

  /**
   * Get all accumulated tool calls and reset state.
   */
  flushToolCalls(): ToolCall[] {
    const calls: ToolCall[] = [];
    for (const delta of this.pendingToolCalls.values()) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(delta.argumentsJson);
      } catch {
        // Try to repair truncated JSON before giving up
        const repaired = repairJson(delta.argumentsJson);
        if (repaired) {
          try {
            args = JSON.parse(repaired);
            console.warn(
              `[streamInterceptor] Repaired truncated tool call args for "${delta.name}":`,
              `raw=${JSON.stringify(delta.argumentsJson)} → repaired=${repaired}`,
            );
          } catch {
            console.error(
              `[streamInterceptor] Failed to parse tool call arguments for "${delta.name}" (id=${delta.id}):`,
              `raw=${JSON.stringify(delta.argumentsJson)}`,
            );
            args = { _raw: delta.argumentsJson };
          }
        } else {
          console.error(
            `[streamInterceptor] Failed to parse tool call arguments for "${delta.name}" (id=${delta.id}):`,
            `raw=${JSON.stringify(delta.argumentsJson)}`,
          );
          args = { _raw: delta.argumentsJson };
        }
      }
      calls.push({
        id: delta.id,
        name: delta.name,
        arguments: args,
      });
    }
    this.pendingToolCalls.clear();
    return calls;
  }

  /**
   * Reset interceptor state (e.g., between tool call rounds).
   */
  reset(): void {
    this.pendingToolCalls.clear();
    this.inThinking = false;
    this.inToolCall = false;
    this.toolCallBuffer = "";
    this.toolCallIndex = 0;
    this.contentBuffer = "";
  }
}

export interface ProcessResult {
  contentDelta?: string;
  thinkingDelta?: string;
  toolCallDeltas?: ToolCallDelta[];
  isToolCallComplete?: boolean;
  isDone?: boolean;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

/**
 * Parse a raw SSE text blob into individual data strings.
 * Handles multi-line SSE data and partial chunks.
 */
export function parseSSELines(text: string): string[] {
  const results: string[] = [];
  const lines = text.split("\n");
  for (const line of lines) {
    if (line.startsWith("data: ")) {
      results.push(line.slice(6).trim());
    }
  }
  return results;
}

/**
 * Stateful SSE line buffer that handles TCP chunk boundaries.
 *
 * TCP can split an SSE `data: {...}\n` line across multiple reader chunks.
 * This class buffers partial lines and only yields complete ones.
 */
export class SSELineBuffer {
  private partial = "";

  /**
   * Feed a raw chunk from the reader and return complete data strings.
   */
  feed(chunk: string): string[] {
    const text = this.partial + chunk;
    const lines = text.split("\n");

    // Last element is either "" (chunk ended with \n) or a partial line.
    // Keep it in the buffer for the next feed() call.
    this.partial = lines.pop() ?? "";

    const results: string[] = [];
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        results.push(line.slice(6).trim());
      }
    }
    return results;
  }

  /**
   * Flush any remaining partial line (call at stream end).
   */
  flush(): string[] {
    if (!this.partial) return [];
    const line = this.partial;
    this.partial = "";
    if (line.startsWith("data: ")) {
      return [line.slice(6).trim()];
    }
    return [];
  }
}
