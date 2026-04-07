// Vision content parts (OpenAI format)
export interface TextContentPart {
  type: "text";
  text: string;
}

export interface ImageContentPart {
  type: "image_url";
  image_url: { url: string };
}

export type ContentPart = TextContentPart | ImageContentPart;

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
}

export interface ToolCallInfo {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface SourceCitation {
  url: string;
  title: string;
}

// ---------------------------------------------------------------------------
// Widget system — interactive components embedded in system messages
// ---------------------------------------------------------------------------

export interface McpServerCardData {
  name: string;
  url: string;
  transport: "sse" | "streamable-http";
  connected: boolean;
  toolCount: number;
  /** Whether this server is already registered as an mcp2cli source */
  alreadyRegistered: boolean;
}

export interface McpPickerWidget {
  type: "mcp-picker";
  servers: McpServerCardData[];
}

export type WidgetData = McpPickerWidget;

export type InlineToolCallStatus = "pending" | "running" | "done" | "error";

export interface InlineToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: InlineToolCallStatus;
  result?: string;
  error?: string;
  /** Real-time progress text from long-running tools (e.g., "Downloading 45%"). */
  progress?: string;
  /** Which orchestrator round this tool call belongs to (1-based). */
  round?: number;
}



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
}

export interface ConversationMeta {
  id: string;
  title: string;
  model: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
}
