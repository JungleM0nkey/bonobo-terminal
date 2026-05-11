// Types used locally — import for use + re-export
import type { ContentPart as _ContentPart, InlineToolCall as _InlineToolCall, SourceCitation as _SourceCitation, McpServerCardData as _McpServerCardData } from "@bonobo/ui";
export type ContentPart = _ContentPart;
export type InlineToolCall = _InlineToolCall;
export type SourceCitation = _SourceCitation;
export type McpServerCardData = _McpServerCardData;

// Types only re-exported (not used in this file)
export type { TextContentPart, ImageContentPart, InlineToolCallStatus, ChatSidebarItem } from "@bonobo/ui";

export interface TokenStats {
  totalTokens: number;
  tokensPerSecond: number;
}

export interface ChatMessage {
  id: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;
  thinking?: string | null;
  tool_calls?: ToolCallInfo[];
  tool_call_id?: string;
  inlineToolCalls?: InlineToolCall[];
  sources?: SourceCitation[];
  /** Interactive widget data (ephemeral, not persisted to IndexedDB). */
  widget?: WidgetData;
  timestamp: number;
  tokenStats?: TokenStats;
  /** Preset metadata captured at creation time so the message header keeps
   *  showing the model that produced it even after the active preset changes.
   *  Assistant messages only; legacy persisted messages may have these unset. */
  model?: string;
  modelAvatarAuthor?: string | null;
  modelIsRemote?: boolean;
  modelRepoId?: string;
  /** Wall-clock duration of the assistant turn, measured client-side from the
   *  start of the chat request to the SSE `[DONE]` event. Surfaced in the 3D
   *  memory-graph link detail panel. */
  generationMs?: number;
  /** Number of tool rounds executed during the turn (0 = no tools). */
  stepCount?: number;
}

export interface ToolCallInfo {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Widget system — interactive components embedded in system messages
// ---------------------------------------------------------------------------

export interface McpPickerWidget {
  type: "mcp-picker";
  servers: McpServerCardData[];
}

export interface ProjectPickerWidget {
  type: "project-picker";
  /** The user's original message — sent to the LLM after project selection. */
  pendingMessage: string;
}

export type WidgetData = McpPickerWidget | ProjectPickerWidget;


/** Serialize content for storage — ContentPart[] becomes JSON string */
export function serializeContent(content: string | ContentPart[] | null): string | null {
  if (content === null || typeof content === "string") return content;
  return JSON.stringify(content);
}

/** Deserialize content from storage — JSON string becomes ContentPart[] if applicable */
export function deserializeContent(content: string | null): string | ContentPart[] | null {
  if (content === null) return null;
  if (content.startsWith("[")) {
    try {
      const parsed = JSON.parse(content);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((p: unknown) =>
          typeof p === "object" && p !== null && "type" in p &&
          ((p as Record<string, unknown>).type === "text" || (p as Record<string, unknown>).type === "image_url")
        )
      ) {
        return parsed as ContentPart[];
      }
    } catch {
      // Not valid ContentPart[] JSON
    }
  }
  return content;
}

export interface Conversation {
  id: string;
  title: string;
  model: string;
  cwd: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  /** Explicit tab-bar sort order (lower = more left). 0 = unset (fallback to updatedAt). */
  sortOrder: number;
  /** Project this conversation is associated with.
   *  undefined = not yet prompted. "none" = user skipped. Otherwise a project UUID. */
  projectId?: string;
  /** When true, the backend enters plan-mode (generates a TODO before executing).
   *  Sticky per conversation. New conversations inherit settingsStore.defaultPlanMode. */
  planMode?: boolean;
}

export interface ConversationMeta {
  id: string;
  title: string;
  model: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
}
