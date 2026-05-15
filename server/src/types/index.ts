// Shared backend types

export type RiskTier = "read" | "write" | "execute" | "destructive";

export type ToolCategory =
  | "shell" | "file_io" | "code_search" | "web" | "memory"
  | "media" | "ssh" | "system" | "mcp_agents" | "meta";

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

export interface ToolAnnotations {
  /** Friendly name from the MCP `ToolAnnotations.title` field (distinct from `Tool.title`). */
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  // Open by design — MCP annotation vocabulary is extensible.
  // Unknown future hints flow through unchanged.
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  title?: string;          // optional in TS so mcpToolAdapter can omit when MCP server provides no `tool.title`.
  category?: ToolCategory; // optional in TS so mcpToolAdapter can produce categorised tools without redefining the type.
  description: string;
  parameters: Record<string, unknown>;
  riskTier: RiskTier;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
  // existing optional fields below
  required?: string[];
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  content: string;
  status: "success" | "error" | "denied";
}

export interface OpenAIToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
  /** Client-side wall-clock timing forwarded by the memory-graph endpoint. */
  timestamp?: number;
  generationMs?: number;
  stepCount?: number;
  /** Assistant-message metadata forwarded by the memory-graph endpoint so
   *  the 3D context-tree sidebar can surface model name+icon and per-turn
   *  token stats without a second round-trip. Server only consumes these in
   *  buildMemoryGraph(); chat orchestration ignores them. */
  model?: string;
  modelAvatarAuthor?: string | null;
  tokensTotal?: number;
  tokensPerSec?: number;
  /** Per-tool-round usage snapshots forwarded so the memory-graph node can
   *  render a per-round breakdown in the context-tree sidebar. */
  roundUsage?: Array<{
    round: number;
    promptTokens: number;
    completionTokens: number;
    ms: number;
  }>;
}

export interface SSEChunk {
  id?: string;
  choices: Array<{
    delta: {
      role?: string;
      content?: string | null;
      /** Structured reasoning/thinking content (used by DeepSeek, Synthetic, etc.)
       *  instead of <think> tags inside content.
       *  DeepSeek uses "reasoning_content", Kimi-K2.5 uses "reasoning". */
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface ConversationMeta {
  id: string;
  title: string;
  model: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
}
