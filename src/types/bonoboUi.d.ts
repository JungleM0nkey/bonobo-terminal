/**
 * Module augmentation for @bonobo/ui until the library catches up.
 *
 * Pending additions to upstream:
 *   - InlineToolCall.streamingArgs + StreamingCodeBlock component
 *     (live-streamed authored args for write_file/exec_script/exec_tool_chain)
 *   - MemoryGraphNode assistant-turn metadata: model, modelAvatarAuthor,
 *     tokensTotal, tokensPerSec, roundUsage (sidebar-only fields surfaced by
 *     the host's memoryGraphService projection)
 *
 * (ModelPreset.avatarAuthor was promoted to the library in @bonobo/ui@0.8.1.)
 *
 * Once a library bump picks the remaining block up and the host is re-pinned,
 * delete this file.
 */
import "@bonobo/ui";
import type { ComponentType } from "react";

declare module "@bonobo/ui" {
  interface InlineToolCall {
    /** Live partial values of authored-content args (write_file/exec_script/exec_tool_chain). */
    streamingArgs?: Record<string, string>;
    /**
     * Human-friendly label from the backend approval payload (populated when the
     * tool has a JSON catalog `title`). When absent, displayLabel() falls back to
     * the tool's snake_case name.
     */
    displayName?: string;
  }

  /** Per-tool-round usage snapshot. Server emits one `round_usage` SSE event
   *  after each round in a multi-step turn; the frontend appends to the
   *  assistant message's `roundUsage` array and persists to Dexie. */
  export interface RoundUsage {
    /** 1-based round index within the assistant turn. */
    round: number;
    promptTokens: number;
    completionTokens: number;
    /** Wall-clock ms from round start to round-end SSE finalization. */
    ms: number;
  }

  interface MemoryGraphNode {
    /** Assistant nodes: model preset name as it was when the message was
     *  produced. Drives the sidebar's model label. */
    model?: string;
    /** Assistant nodes: HF org/user slug for avatar resolution via
     *  <ModelAvatar avatarAuthor={...}>. May be null when the preset has
     *  no avatar (e.g. Anthropic — falls back to provider favicon). */
    modelAvatarAuthor?: string | null;
    /** Assistant nodes: completion-token count from the SSE `usage` event. */
    tokensTotal?: number;
    /** Assistant nodes: average tokens/sec over the wall-clock turn. */
    tokensPerSec?: number;
    /** Assistant nodes: per-tool-round usage breakdown. Only populated for
     *  turns that ran ≥1 tool round (single-round turns omit the field). */
    roundUsage?: RoundUsage[];
  }

  /** Props for the live streaming-arg syntax-highlighted code block. */
  export interface StreamingCodeBlockProps {
    code: string;
    language?: string;
    maxHeight?: number | string;
  }

  /** Live syntax-highlighted code block for streaming tool args. */
  export const StreamingCodeBlock: ComponentType<StreamingCodeBlockProps>;
}
