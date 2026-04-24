import type { ServerWebSocket } from "bun";
import type { ToolCall, ToolResult } from "../types/index.js";
import { createLogger } from "../utils/logger.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const log = createLogger("approval");

export interface ApprovalWSData {
  convId: string;
}

export type ApprovalDecision = "approve" | "approve-all-remaining" | "reject";

export interface RequestApprovalOptions {
  chainContext?: { chainId: string; kind: "inner" };
  allowApproveAllRemaining?: boolean;
  /**
   * Optional human-friendly label sent to the frontend's approval modal.
   * When omitted, frontend falls back to tool.title or tool.name via displayLabel().
   */
  displayName?: string;
}

export function parseApprovalDecision(
  data: Record<string, unknown> | null | undefined
): ApprovalDecision | null {
  if (!data || typeof data.type !== "string") return null;
  if (data.type === "tool:approve") return "approve";
  if (data.type === "tool:approve-all-remaining") return "approve-all-remaining";
  if (data.type === "tool:deny") return "reject";
  return null;
}

// Pending approval requests — resolved when user approves/denies
const pendingApprovals = new Map<
  string,
  {
    resolve: (decision: ApprovalDecision) => void;
    toolCall: ToolCall;
    convId: string;
    timer: ReturnType<typeof setTimeout>;
  }
>();

// Pending sudo password requests — resolved when user submits password
const pendingSudoRequests = new Map<
  string, // requestId
  {
    resolve: (password: string | null) => void;
    convId: string;
    timer: ReturnType<typeof setTimeout>;
  }
>();

// Sensitive fields to redact before sending to frontend
const REDACTED_FIELDS = new Set(["password", "key_path", "private_key", "passphrase"]);

// Active WebSocket connections per conversation
const approvalConnections = new Map<
  string,
  Set<ServerWebSocket<ApprovalWSData>>
>();

export function handleApprovalOpen(
  ws: ServerWebSocket<ApprovalWSData>
): void {
  const { convId } = ws.data;
  if (!approvalConnections.has(convId)) {
    approvalConnections.set(convId, new Set());
  }
  approvalConnections.get(convId)!.add(ws);
}

export function handleApprovalMessage(
  _ws: ServerWebSocket<ApprovalWSData>,
  message: string | ArrayBuffer
): void {
  if (typeof message !== "string") return;

  try {
    const data = JSON.parse(message);

    const decision = parseApprovalDecision(data);
    if (decision && typeof data.toolCallId === "string") {
      const pending = pendingApprovals.get(data.toolCallId);
      if (pending) {
        pending.resolve(decision);
        pendingApprovals.delete(data.toolCallId);
      }
      return;
    }

    if (data.type === "sudo:response" && data.requestId) {
      const pending = pendingSudoRequests.get(data.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        // password is null when user cancels
        pending.resolve(typeof data.password === "string" ? data.password : null);
        pendingSudoRequests.delete(data.requestId);
      }
    }
  } catch { /* expected: invalid JSON from client */ }
}

export function handleApprovalClose(
  ws: ServerWebSocket<ApprovalWSData>
): void {
  const { convId } = ws.data;
  const connections = approvalConnections.get(convId);
  if (connections) {
    connections.delete(ws);
    if (connections.size === 0) {
      approvalConnections.delete(convId);
      // Auto-deny all pending approvals for this conversation
      for (const [id, pending] of pendingApprovals) {
        if (pending.convId === convId) {
          clearTimeout(pending.timer);
          pending.resolve("reject");
          pendingApprovals.delete(id);
        }
      }
      // Auto-cancel all pending sudo requests for this conversation
      for (const [id, pending] of pendingSudoRequests) {
        if (pending.convId === convId) {
          clearTimeout(pending.timer);
          pending.resolve(null);
          pendingSudoRequests.delete(id);
        }
      }
    }
  }
}

/**
 * Request approval from the user for a tool call.
 * Sends the request via WebSocket and waits for the response.
 * Returns a discriminated ApprovalDecision.
 */
export async function requestApproval(
  convId: string,
  toolCall: ToolCall,
  riskTier: string,
  batchInfo?: { index: number; total: number },
  options?: RequestApprovalOptions,
): Promise<ApprovalDecision> {
  const connections = approvalConnections.get(convId);
  if (!connections || connections.size === 0) {
    log.warn(`No approval WS connections for conversation ${convId}`);
    return "reject";
  }

  // Redact sensitive fields before sending to frontend
  const sanitizedArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(toolCall.arguments)) {
    if (k === "_plan" || k === "_dynamicWarning") continue;
    sanitizedArgs[k] = REDACTED_FIELDS.has(k) ? "***" : v;
  }

  const planField = toolCall.name === "exec_tool_chain"
    ? (toolCall.arguments as Record<string, unknown>)._plan
    : undefined;
  const dynamicWarning = toolCall.name === "exec_tool_chain"
    ? (toolCall.arguments as Record<string, unknown>)._dynamicWarning
    : undefined;

  const payload = JSON.stringify({
    type: "tool:request",
    toolCall: {
      id: toolCall.id,
      name: toolCall.name,
      arguments: sanitizedArgs,
      riskTier,
      // `!== undefined` not `&&` — empty string is "explicitly absent" not "falsy missing".
      ...(options?.displayName !== undefined && { displayName: options.displayName }),
    },
    ...(batchInfo && batchInfo.total > 1 && {
      approvalIndex: batchInfo.index,
      approvalTotal: batchInfo.total,
    }),
    ...(planField !== undefined && { plan: planField }),
    ...(dynamicWarning !== undefined && { dynamicWarning }),
    ...(options?.chainContext && { chainContext: options.chainContext }),
    ...(options?.allowApproveAllRemaining && { allowApproveAllRemaining: true }),
  });

  for (const ws of connections) {
    try {
      ws.send(payload);
    } catch (err) {
      log.warn(`ws send failed: ${getErrorMessage(err)}`);
    }
  }

  // Wait for approval/denial (60s timeout, auto-reject if no response)
  return new Promise<ApprovalDecision>((resolvePromise) => {
    const timer = setTimeout(() => {
      if (pendingApprovals.has(toolCall.id)) {
        pendingApprovals.delete(toolCall.id);
        resolvePromise("reject");
      }
    }, 60_000);

    pendingApprovals.set(toolCall.id, {
      resolve: (decision: ApprovalDecision) => {
        clearTimeout(timer);
        resolvePromise(decision);
      },
      toolCall,
      convId,
      timer,
    });
  });
}

/**
 * Boolean adapter for requestApproval.
 * Returns true for "approve" or "approve-all-remaining", false for "reject".
 * Use this for existing callers that only need a boolean result.
 */
export async function requestApprovalBoolean(
  convId: string,
  toolCall: ToolCall,
  riskTier: string,
  batchInfo?: { index: number; total: number },
): Promise<boolean> {
  const decision = await requestApproval(convId, toolCall, riskTier, batchInfo);
  return decision === "approve" || decision === "approve-all-remaining";
}

/**
 * Request the sudo password from the user via WebSocket.
 * Returns the password string, or null if the user cancels or times out.
 */
export async function requestSudoPassword(
  convId: string,
  command: string,
): Promise<string | null> {
  const connections = approvalConnections.get(convId);
  if (!connections || connections.size === 0) {
    return null;
  }

  const requestId = crypto.randomUUID();

  const payload = JSON.stringify({
    type: "sudo:request",
    requestId,
    command,
  });

  for (const ws of connections) {
    try {
      ws.send(payload);
    } catch (err) {
      log.warn(`ws send failed: ${getErrorMessage(err)}`);
    }
  }

  return new Promise<string | null>((resolvePromise) => {
    const timer = setTimeout(() => {
      if (pendingSudoRequests.has(requestId)) {
        pendingSudoRequests.delete(requestId);
        resolvePromise(null);
      }
    }, 120_000); // 2 minute timeout

    pendingSudoRequests.set(requestId, {
      resolve: (password: string | null) => {
        clearTimeout(timer);
        resolvePromise(password);
      },
      convId,
      timer,
    });
  });
}

/**
 * Send a tool result notification to the frontend.
 */
export function sendToolResult(
  convId: string,
  result: ToolResult
): void {
  const connections = approvalConnections.get(convId);
  if (!connections) return;

  const payload = JSON.stringify({
    type: "tool:result",
    ...result,
  });

  for (const ws of connections) {
    try {
      ws.send(payload);
    } catch (err) {
      log.warn(`ws send failed: ${getErrorMessage(err)}`);
    }
  }
}
