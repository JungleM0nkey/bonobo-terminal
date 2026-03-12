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

export type InlineToolCallStatus = "pending" | "running" | "done" | "error";

export interface InlineToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: InlineToolCallStatus;
  result?: string;
  error?: string;
}

/** Extract plain text from content (string, ContentPart[], or null) */
export function getTextContent(content: string | ContentPart[] | null): string | null {
  if (content === null) return null;
  if (typeof content === "string") return content;
  return content
    .filter((p): p is TextContentPart => p.type === "text")
    .map((p) => p.text)
    .join("") || null;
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
