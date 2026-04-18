import type { SSEChunk, ToolCall } from "../../types/index.js";
import { repairJson } from "../../utils/jsonRepair.js";
import { recoverArgs } from "../../utils/argRecovery.js";
import { createLogger } from "../../utils/logger.js";
import { parseToolCallXml } from "./toolCallParser.js";
import {
  extractStreamingArgValue,
  STREAMING_TOOL_ARGS,
  type StreamingArgPreview,
} from "./streamingArgExtractor.js";

const log = createLogger("streamInterceptor");

// Re-export utilities for backward compatibility
export { SSELineBuffer, parseSSELines } from "../../utils/sseLineBuffer.js";
export { repairJson } from "../../utils/jsonRepair.js";
export { parseToolCallXml, VALID_TOOL_NAME, sanitizeParamValue } from "./toolCallParser.js";

interface ToolCallDelta {
  index: number;
  id: string;
  name: string;
  argumentsJson: string; // accumulated JSON string
}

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
  private inThinking: boolean;
  private inToolCall = false;

  /** @param startInThinking Set true when the chat template prepends `<think>`
   *  to the generation prompt (e.g. Foundation-Sec). The SSE stream won't
   *  contain the opening tag — only the closing `</think>`. */
  constructor(startInThinking = false) {
    this.inThinking = startInThinking;
  }
  private toolCallBuffer = "";
  private toolCallIndex = 0;
  private contentBuffer = "";
  /** Accumulates reasoning/thinking text for rescue-path tool call detection. */
  private thinkingAccumulator = "";
  private failedToolCallParses = 0;
  private static readonly MAX_FAILED_PARSES = 3;

  /** Live partial values of authored-content args (write_file/exec_script/exec_tool_chain).
   *  Keyed by tool-call id (or `XML_INFLIGHT_ID` until the XML block fully parses). */
  private argPreviews: Map<string, StreamingArgPreview> = new Map();
  /** Sentinel key used while an XML tool-call block is still buffering and
   *  the real call id has not been assigned yet. Remapped on parse. */
  private static readonly XML_INFLIGHT_ID = "__xml_inflight__";

  /**
   * Strip orphan XML tool-call tags that escaped the tag extraction engine.
   * Catches fragments like `</parameter>`, `<function=foo>`, `</tool_call>` etc.
   * that leak into visible content when the model produces malformed XML.
   */
  private static readonly ORPHAN_XML_RE =
    /<\/?(tool_call|function(?:=[^>]*)?|parameter(?:=[^>]*)?)>/g;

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

    // Structured reasoning (Kimi-K2.5 uses "reasoning", DeepSeek uses "reasoning_content")
    const reasoning = choice.delta?.reasoning_content ?? choice.delta?.reasoning;
    if (reasoning) {
      // Detect DeepSeek proprietary DSML tool-call markup leaking into reasoning.
      // The model sometimes emits <｜DSML｜function_calls> in its thinking stream
      // instead of using the native tool_calls API, causing empty content output.
      if (reasoning.includes("<\uff5cDSML\uff5c")) {
        log.warn("DSML markup detected in reasoning stream — model format confusion");
        const cleaned = reasoning.replace(/<\uff5cDSML\uff5c[^>]*>[\s\S]*?(?:<\/\uff5cDSML\uff5c[^>]*>|$)/g, "").trim();
        if (cleaned) {
          result.thinkingDelta = (result.thinkingDelta ?? "") + cleaned;
        }
      } else {
        result.thinkingDelta = (result.thinkingDelta ?? "") + reasoning;
      }
      this.thinkingAccumulator += reasoning;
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

      // Update live arg previews for streaming-target tools (native mode)
      for (const delta of this.pendingToolCalls.values()) {
        if (!STREAMING_TOOL_ARGS[delta.name]) continue;
        const preview = extractStreamingArgValue(delta.argumentsJson, "native", delta.name);
        if (preview) this.argPreviews.set(delta.id, preview);
      }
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
   * Generic streaming tag extraction engine.
   *
   * Scans `text` for delimited regions between `openTag` and `closeTag`,
   * handling partial tags that may be split across SSE chunks.
   *
   * Returns the text outside the tags (`before`), the text inside (`inside`),
   * any leftover text held back due to a partial tag match (`remaining`),
   * and the updated `inTag` / `tagBuffer` state for the next call.
   *
   * Callers wire their own instance fields to the returned state.
   */
  private extractTaggedContent(
    text: string,
    openTag: string,
    closeTag: string,
    inTag: boolean,
    tagBuffer: string,
    options?: { streamInside?: boolean },
  ): {
    before: string;
    inside: string[];
    remaining: string;
    inTag: boolean;
    tagBuffer: string;
  } {
    const streamInside = options?.streamInside ?? false;
    let before = "";
    const inside: string[] = [];
    let remaining = text;
    let currentTagBuffer = tagBuffer;
    let currentlyInTag = inTag;

    while (remaining.length > 0) {
      if (currentlyInTag) {
        const endIdx = remaining.indexOf(closeTag);
        if (endIdx !== -1) {
          currentTagBuffer += remaining.slice(0, endIdx);
          remaining = remaining.slice(endIdx + closeTag.length);
          currentlyInTag = false;
          inside.push(currentTagBuffer);
          currentTagBuffer = "";
        } else {
          const partial = this.checkPartialTag(remaining, closeTag);
          if (partial > 0) {
            const safeContent = remaining.slice(0, remaining.length - partial);
            if (streamInside && safeContent) {
              // Emit buffered + safe content immediately, hold back only the partial tag
              inside.push(currentTagBuffer + safeContent);
              currentTagBuffer = remaining.slice(remaining.length - partial);
            } else {
              currentTagBuffer += remaining.slice(0, remaining.length - partial);
              remaining = remaining.slice(remaining.length - partial);
              currentTagBuffer += remaining;
            }
            remaining = "";
            break; // Wait for more data
          }
          if (streamInside) {
            // Emit all buffered + current content immediately
            inside.push(currentTagBuffer + remaining);
            currentTagBuffer = "";
          } else {
            currentTagBuffer += remaining;
          }
          remaining = "";
        }
      } else {
        const startIdx = remaining.indexOf(openTag);
        if (startIdx !== -1) {
          before += remaining.slice(0, startIdx);
          remaining = remaining.slice(startIdx + openTag.length);
          currentlyInTag = true;
          currentTagBuffer = "";
        } else {
          const partial = this.checkPartialTag(remaining, openTag);
          if (partial > 0) {
            before += remaining.slice(0, remaining.length - partial);
            // Return the partial tag chars as `remaining` so the caller
            // can stash them in the appropriate buffer for the next chunk
            return {
              before,
              inside,
              remaining: remaining.slice(remaining.length - partial),
              inTag: currentlyInTag,
              tagBuffer: currentTagBuffer,
            };
          }
          before += remaining;
          remaining = "";
        }
      }
    }

    return {
      before,
      inside,
      remaining: "",
      inTag: currentlyInTag,
      tagBuffer: currentTagBuffer,
    };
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
    const extracted = this.extractTaggedContent(
      text,
      "<tool_call>",
      "</tool_call>",
      this.inToolCall,
      this.toolCallBuffer,
    );

    this.inToolCall = extracted.inTag;
    this.toolCallBuffer = extracted.tagBuffer;

    // Stash any partial open-tag residual back in contentBuffer for next chunk
    if (extracted.remaining) {
      this.contentBuffer = extracted.remaining + this.contentBuffer;
    }

    let content = extracted.before;

    // Post-process each completed tool call block. For streaming-target tools,
    // capture the final value of their authored arg as a preview so the
    // frontend's last delta matches what tool_calls SSE will deliver.
    for (const block of extracted.inside) {
      const parsed = parseToolCallXml(block);
      if (parsed) {
        this.failedToolCallParses = 0;
        const idx = this.toolCallIndex++;
        const callId = `call_${crypto.randomUUID()}`;
        this.pendingToolCalls.set(idx, {
          index: idx,
          id: callId,
          name: parsed.name,
          argumentsJson: JSON.stringify(parsed.arguments),
        });
        const argName = STREAMING_TOOL_ARGS[parsed.name];
        if (argName) {
          const value = parsed.arguments[argName];
          if (typeof value === "string" && value.length > 0) {
            this.argPreviews.set(callId, { argName, partial: value, toolName: parsed.name });
          }
        }
      } else {
        this.failedToolCallParses++;
        if (this.failedToolCallParses >= StreamInterceptor.MAX_FAILED_PARSES) {
          // Model is stuck generating malformed tool calls -- stop parsing them
          // and emit remaining text as content to break the silent loop
          this.inToolCall = false;
        }
      }
    }

    // Live preview for the still-open <tool_call> block (if any). The buffer
    // now reflects only the in-flight block (completed blocks were consumed
    // into `extracted.inside` above). Clear stale sentinel first so a closed
    // block's old preview can't linger.
    this.argPreviews.delete(StreamInterceptor.XML_INFLIGHT_ID);
    if (this.inToolCall && this.toolCallBuffer) {
      const preview = extractStreamingArgValue(this.toolCallBuffer, "xml");
      if (preview) {
        this.argPreviews.set(StreamInterceptor.XML_INFLIGHT_ID, preview);
      }
    }

    // Strip orphan XML tool tags that leaked through (malformed tool calls)
    const sanitized = content.replace(StreamInterceptor.ORPHAN_XML_RE, "");

    const result: { content?: string; toolCallDeltas?: ToolCallDelta[] } = {};
    // Preserve whitespace-only deltas — dropping them glues consecutive
    // code lines together (e.g., "import os" + "\n" + "import sys" becomes
    // "import osimport sys"). Use a truthy check (empty string only) so that
    // pure newlines and indentation chunks survive. Matches parseThinkingContent.
    if (sanitized) result.content = sanitized;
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
    // Prepend incoming text to the content buffer (may contain partial tag leftovers)
    this.contentBuffer += text;

    const extracted = this.extractTaggedContent(
      this.contentBuffer,
      "<think>",
      "</think>",
      this.inThinking,
      "", // thinking uses no persistent tag buffer -- inside content goes straight to output
      { streamInside: true },
    );

    this.inThinking = extracted.inTag;
    // Anything held back (partial tags or still-inside-tag buffer) stays in contentBuffer
    this.contentBuffer = extracted.remaining || extracted.tagBuffer;

    const content = extracted.before;
    const thinking = extracted.inside.join("");

    // Strip orphan XML tool tags from both content and thinking
    const sanitizedContent = content.replace(StreamInterceptor.ORPHAN_XML_RE, "");
    const sanitizedThinking = thinking.replace(StreamInterceptor.ORPHAN_XML_RE, "");

    const result: { content?: string; thinking?: string } = {};
    if (sanitizedContent) result.content = sanitizedContent;
    if (sanitizedThinking) result.thinking = sanitizedThinking;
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
   * Returns live partial values of authored-content args for streaming-target
   * tool calls. Map key = tool call id (or sentinel while XML is buffering).
   * Caller should filter out the sentinel when forwarding to the client.
   */
  getArgPreviews(): Map<string, StreamingArgPreview> {
    return this.argPreviews;
  }

  /** Sentinel id used while an XML tool-call block is mid-buffer. */
  static readonly XML_INFLIGHT_PREVIEW_ID = StreamInterceptor.XML_INFLIGHT_ID;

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
            log.warn(
              `Repaired truncated tool call args for "${delta.name}": raw=${JSON.stringify(delta.argumentsJson)} → repaired=${repaired}`,
            );
          } catch {
            log.error(
              `Failed to parse tool call arguments for "${delta.name}" (id=${delta.id}): raw=${JSON.stringify(delta.argumentsJson)}`,
            );
            args = { _raw: delta.argumentsJson };
          }
        } else {
          log.error(
            `Failed to parse tool call arguments for "${delta.name}" (id=${delta.id}): raw=${JSON.stringify(delta.argumentsJson)}`,
          );
          args = { _raw: delta.argumentsJson };
        }
      }
      // Attempt recovery for garbled args (corrupted keys or _raw fallback).
      // Small models frequently emit broken XML that produces _raw or wrong keys.
      args = recoverArgs(delta.name, args);

      calls.push({
        id: delta.id,
        name: delta.name,
        arguments: args,
      });
    }
    this.pendingToolCalls.clear();
    this.argPreviews.clear();
    return calls;
  }

  /**
   * Rescue XML tool calls from content when native mode model falls back to XML output.
   *
   * Called by roundExecutor when the stream ends (isDone) and no structured tool calls
   * were detected. If the accumulated content contains `<function=...>` XML, parse it
   * and return tool calls. This handles models that output XML text instead of using
   * the grammar-constrained tool_calls format.
   */
  rescueXmlToolCalls(content: string): ToolCall[] {
    // Check both content and accumulated thinking — reasoning models may emit
    // tool call XML in the reasoning_content SSE field instead of content.
    const searchText = this.thinkingAccumulator
      ? content + "\n" + this.thinkingAccumulator
      : content;

    if (!searchText.includes("<function=")) return [];

    const xmlBlocks = searchText.match(/<function=[\s\S]*?<\/function>/g);
    if (!xmlBlocks || xmlBlocks.length === 0) return [];

    const source = content.includes("<function=") ? "content" : "reasoning";
    const calls: ToolCall[] = [];
    for (const block of xmlBlocks) {
      const parsed = parseToolCallXml(block);
      if (parsed) {
        log.info(`Rescued XML tool call from ${source}: ${parsed.name}`);
        calls.push({
          id: `rescue_${crypto.randomUUID()}`,
          name: parsed.name,
          arguments: parsed.arguments,
        });
      }
    }
    return calls;
  }

  /**
   * Inject a tool call into pending state (used by XML rescue to feed calls
   * back into the normal flushToolCalls → dispatch pipeline).
   */
  injectToolCall(index: number, id: string, name: string, args: Record<string, unknown>): void {
    this.pendingToolCalls.set(index, {
      index,
      id,
      name,
      argumentsJson: JSON.stringify(args),
    });
  }

  /**
   * Reset interceptor state (e.g., between tool call rounds).
   */
  reset(): void {
    this.pendingToolCalls.clear();
    this.argPreviews.clear();
    this.inThinking = false;
    this.inToolCall = false;
    this.toolCallBuffer = "";
    this.toolCallIndex = 0;
    this.contentBuffer = "";
    this.thinkingAccumulator = "";
  }
}

interface ProcessResult {
  contentDelta?: string;
  thinkingDelta?: string;
  toolCallDeltas?: ToolCallDelta[];
  isToolCallComplete?: boolean;
  isDone?: boolean;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

// parseSSELines and SSELineBuffer are re-exported from utils/sseLineBuffer.ts
// at the top of this file for backward compatibility.
