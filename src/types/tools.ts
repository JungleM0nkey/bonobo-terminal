// Re-export tool types from @bonobo/ui — single source of truth
export type { RiskTier, ToolCall, ToolResult, ToolApprovalRequest, ToolApprovalResponse } from "@bonobo/ui";

// ---------------------------------------------------------------------------
// Extended approval fields — added by Task 13 (B1 hardening)
// These fields are emitted by the backend on exec_tool_chain outer approvals
// (plan + dynamicWarning) and on inner-call approvals (chainContext +
// allowApproveAllRemaining). They are NOT part of @bonobo/ui's ToolCall to
// avoid a library publish cycle.
// ---------------------------------------------------------------------------

export interface ChainPlanEntry {
  tool: string;
  args: unknown;
  argsStatic: boolean;
  riskTier: "read" | "write" | "execute" | "destructive" | "unknown";
  line: number;
  insideLoop: boolean;
  nestedCallTool?: { tool: string; argsStatic: boolean };
}

export interface ChainApprovalFields {
  /** Pre-flight call plan — present on outer exec_tool_chain approvals. */
  plan?: ChainPlanEntry[];
  /** Warning text when the chain has dynamic or in-loop calls. */
  dynamicWarning?: string;
  /** Present on inner-call approvals mid-chain. */
  chainContext?: { chainId: string; kind: "inner" };
  /** When true, the approval UI shows an "Approve all remaining" button. */
  allowApproveAllRemaining?: boolean;
  /** When true, the approval UI shows an "Approve all (this turn)" button.
   *  Sent for all non-destructive tier requests. The matching client message
   *  is `tool:approve-all-turn`. */
  allowApproveAllTurn?: boolean;
  /**
   * Human-friendly label from the backend approval payload. Populated when the
   * tool has a JSON catalog `title`. Frontend falls back to tool.name via displayLabel().
   */
  displayName?: string;
}

/** ToolCall with optional chain-approval extensions. */
export type ExtendedToolCall = import("@bonobo/ui").ToolCall & ChainApprovalFields;
