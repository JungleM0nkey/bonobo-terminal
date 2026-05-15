// Types used locally — import for use + re-export
import type { ContentPart as _ContentPart, InlineToolCall as _InlineToolCall, SourceCitation as _SourceCitation, McpServerCardData as _McpServerCardData, RoundUsage as _RoundUsage } from "@bonobo/ui";
export type ContentPart = _ContentPart;
export type InlineToolCall = _InlineToolCall;
export type SourceCitation = _SourceCitation;
export type McpServerCardData = _McpServerCardData;
export type RoundUsage = _RoundUsage;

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
  /** Per-tool-round usage breakdown (one entry per round). Appended live
   *  from `round_usage` SSE events; persisted to Dexie as a JSON column so
   *  the breakdown survives reloads. Multi-round turns only — single-round
   *  turns are fully described by the `usage` totals. */
  roundUsage?: RoundUsage[];
  /** Phase D: payload of the `max_rounds_hit` SSE event for this turn.
   *  When present, `<ChatMessage>` renders a Continue-CTA banner. */
  maxRoundsHit?: {
    roundsUsed: number;
    toolCallsCompleted: number;
    hadPendingToolCalls: boolean;
    contentLength: number;
  };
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

/**
 * In-memory conversation index entry. Phase D2 replaced the eager
 * `messages: ChatMessage[]` array with a denormalized `messageCount` so the
 * sidebar can render without holding every body in RAM. Bodies are loaded
 * on demand via `services/conversationBodies.ts` (see also `useConversationBody`).
 *
 * The active conversation's messages live separately at
 * `useConversationStore.activeMessages` for selector granularity (streaming
 * tokens don't churn the index Map's identity).
 */
export interface Conversation {
  id: string;
  title: string;
  model: string;
  cwd: string;
  /** Denormalized count, hydrated at boot via storageService.listConversationsWithCounts.
   *  Maintained by addMessage / removeLastMessage / regenerate paths. */
  messageCount: number;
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
  /** Per-conversation override for the streaming-round budget. When set, beats
   *  `settingsStore.defaultMaxRounds` for this conversation only. Set by the
   *  Continue-CTA banner (Phase D) when the user bumps rounds mid-task. */
  maxRoundsOverride?: number;
}

/** Boot/load shape: metadata + body. Used by `listConversationsWithCounts` and
 *  the `useConversations` hydration path; everywhere else uses `Conversation`
 *  (the index entry) + a separate body lookup. */
export interface ConversationWithBody extends Conversation {
  messages: ChatMessage[];
}

export interface ConversationMeta {
  id: string;
  title: string;
  model: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
}
