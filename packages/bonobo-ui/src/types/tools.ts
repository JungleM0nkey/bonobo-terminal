export type RiskTier = "read" | "write" | "execute" | "destructive";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  riskTier?: RiskTier;
  approvalIndex?: number;
  approvalTotal?: number;
}

export interface ToolResult {
  toolCallId: string;
  content: string;
  status: "success" | "error" | "denied";
}

export interface ToolApprovalRequest {
  type: "tool:request";
  toolCall: ToolCall;
}

export interface ToolApprovalResponse {
  type: "tool:approve" | "tool:deny";
  toolCallId: string;
}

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

export interface SourceCitation {
  url: string;
  title: string;
}

export interface McpServerCardData {
  name: string;
  url: string;
  transport: "sse" | "streamable-http";
  connected: boolean;
  toolCount: number;
  /** Whether this server is already registered as an mcp2cli source */
  alreadyRegistered: boolean;
}

export interface ChatSidebarItem {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: number;
}
