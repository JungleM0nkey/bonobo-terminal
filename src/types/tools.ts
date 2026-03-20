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
