import type { ServerWebSocket } from "bun";
import type { ToolCall, ToolResult } from "../types/index.js";
import { createLogger } from "../utils/logger.js";
import { broadcastApprovalMessage } from "./approvalEmitter.js";
import type { ToolRequestMessage } from "@bonobo/shared-schemas";

const log = createLogger("approval");

export interface ApprovalWSData {
  convId: string;
}

export type ApprovalDecision =
  | "approve"
  | "approve-all-remaining"
  | "approve-all-turn"
  | "reject";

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
  if (data.type === "tool:approve-all-turn") return "approve-all-turn";
  if (data.type === "tool:deny") return "reject";
  return null;
}

// ---------------------------------------------------------------------------
// Turn-scoped approve-all flag
// ---------------------------------------------------------------------------
//
// When the user clicks "Approve all (this turn)" on a pending approval, we
// short-circuit every subsequent non-destructive `requestApproval` call for
// the same convId until the next `/api/chat` POST clears the flag (see
// `chatOrchestrator.orchestrateChat`). Destructive-tier calls always
// re-prompt regardless of this flag — that floor is enforced at the gate in
// `requestApproval()` below, not at the UI, so the safety property holds
// even if a buggy/forged client emits `approve-all-turn` for a destructive
// tool.

const approveAllForTurn = new Set<string>();

export function setApproveAllForTurn(convId: string): void {
  approveAllForTurn.add(convId);
}

export function clearApproveAllForTurn(convId: string): void {
  approveAllForTurn.delete(convId);
}

export function isApproveAllForTurn(convId: string): boolean {
  return approveAllForTurn.has(convId);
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
        // Latch the turn-scoped flag BEFORE resolving so any sibling
        // approval already queued (or one that arrives before the chat
        // orchestrator processes the next round) auto-resolves through the
        // gate in `requestApproval()`.
        if (decision === "approve-all-turn") {
          setApproveAllForTurn(pending.convId);
        }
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
      // Last WS disconnect ≠ DELETE — abandoned sessions never hit
      // `DELETE /api/conversations/:id`, so fan out the rest of the
      // per-conversation cleanup here too. Lazy `import()` dodges the
      // module cycle (`conversationCleanup` → `approvalHandler`).
      import("../services/conversationCleanup.js")
        .then(({ cleanupConversation }) => cleanupConversation(convId))
        .catch((err) => {
          log.warn(`cleanupConversation on approval close failed: ${err}`);
        });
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

  // Turn-scoped auto-approve gate. Destructive calls always re-prompt — the
  // safety floor lives here, not in the UI, so a forged client message can't
  // bypass it. See `setApproveAllForTurn` block above for the lifecycle.
  if (riskTier !== "destructive" && isApproveAllForTurn(convId)) {
    log.info(
      `auto-approve via approve-all-turn convId=${convId} tool=${toolCall.name} tier=${riskTier}`,
    );
    return "approve";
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

  const message: ToolRequestMessage = {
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
    ...(dynamicWarning !== undefined && { dynamicWarning: typeof dynamicWarning === "string" ? dynamicWarning : undefined }),
    ...(options?.chainContext && { chainContext: options.chainContext }),
    ...(options?.allowApproveAllRemaining && { allowApproveAllRemaining: true }),
    // Turn-scoped approve-all is offered for everything except destructive.
    // The actual gate ALSO lives server-side in requestApproval, so the UI
    // hint is only about what to render — not about the safety boundary.
    ...(riskTier !== "destructive" && { allowApproveAllTurn: true }),
  };

  broadcastApprovalMessage(connections, message);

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

  broadcastApprovalMessage(connections, {
    type: "sudo:request",
    requestId,
    command,
  });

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

  broadcastApprovalMessage(connections, {
    type: "tool:result",
    toolCallId: result.toolCallId,
    content: result.content,
    status: result.status,
  });
}
