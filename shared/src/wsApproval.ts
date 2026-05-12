/**
 * WebSocket approval channel schemas (`/ws/approval/:convId`).
 *
 * Single source of truth for the JSON messages exchanged between server
 * and frontend on the per-conversation approval WebSocket. Mirrors the
 * Phase A pattern for SSE — both sides parse against these schemas and
 * a drift on either end is caught at compile time + via `safeParse` at
 * runtime.
 *
 * Server emits (server → client):
 *   - `tool:request`   : ask the user to approve/deny a tool call
 *   - `tool:result`    : notify the user the tool finished (cleanup hook)
 *   - `sudo:request`   : ask the user for the sudo password
 *
 * Client emits (client → server):
 *   - `auth`                       : initial bearer-token handshake
 *   - `tool:approve`               : approve this single call
 *   - `tool:approve-all-remaining` : approve this + all remaining calls
 *                                    in the same chain/batch
 *   - `tool:approve-all-turn`      : approve this + every non-destructive
 *                                    tool call until the next user message
 *                                    (turn-scoped auto-approve)
 *   - `tool:deny`                  : reject this call
 *   - `sudo:response`              : reply to a sudo prompt (password=null = cancel)
 *
 * Forward-compat: payload bodies use `.passthrough()` for fields the
 * server may add later (new metadata fields on `tool:request`, etc.).
 * Adding a NEW message type is a breaking change that requires updating
 * this union.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Risk tier — mirrors `RiskTier` in `server/src/types/index.ts`.
// ---------------------------------------------------------------------------

export const RiskTierSchema = z.enum([
  "read",
  "write",
  "execute",
  "destructive",
]);
export type RiskTier = z.infer<typeof RiskTierSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

/** Tool call payload nested inside `tool:request`. */
export const ApprovalToolCallSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    arguments: z.record(z.unknown()),
    // Server transmits a string (the runtime tier), not the enum — keep loose
    // so unknown future tiers parse as `tool:request` rather than dropping the
    // whole envelope. Runtime guards against unknown values separately.
    riskTier: z.string(),
    /** Human-friendly label from backend tool catalog (`tool.title`). */
    displayName: z.string().optional(),
  })
  .passthrough();
export type ApprovalToolCall = z.infer<typeof ApprovalToolCallSchema>;

/** `chainContext` envelope sent for inner calls inside `exec_tool_chain`. */
export const ChainContextSchema = z
  .object({
    chainId: z.string(),
    kind: z.literal("inner"),
  })
  .passthrough();
export type ChainContext = z.infer<typeof ChainContextSchema>;

/** Server asks the user to approve/deny a tool call. */
export const ToolRequestMessageSchema = z
  .object({
    type: z.literal("tool:request"),
    toolCall: ApprovalToolCallSchema,
    /** 1-based index when emitted as part of an N-call batch; omitted for single calls. */
    approvalIndex: z.number().int().positive().optional(),
    approvalTotal: z.number().int().positive().optional(),
    /** `exec_tool_chain` extension — the static-extracted call plan. */
    plan: z.unknown().optional(),
    /** `exec_tool_chain` extension — warning shown when calls are dynamic / in-loop. */
    dynamicWarning: z.string().optional(),
    /** Present when this is an inner call inside an approved `exec_tool_chain` body. */
    chainContext: ChainContextSchema.optional(),
    /** When true, frontend should offer the "approve all remaining" affordance. */
    allowApproveAllRemaining: z.boolean().optional(),
    /** When true, frontend should offer the "Approve all (this turn)" affordance.
     *  Always sent for non-destructive tiers; explicitly omitted for destructive
     *  so the UI never even renders the bypass button for high-risk calls. */
    allowApproveAllTurn: z.boolean().optional(),
  })
  .passthrough();
export type ToolRequestMessage = z.infer<typeof ToolRequestMessageSchema>;

/** Server notifies the user that a tool finished (frontend uses this to
 *  remove the pending entry; the actual result content goes via SSE). */
export const ToolResultMessageSchema = z
  .object({
    type: z.literal("tool:result"),
    toolCallId: z.string(),
    content: z.string(),
    status: z.string(),
  })
  .passthrough();
export type ToolResultMessage = z.infer<typeof ToolResultMessageSchema>;

/** Server asks the user for the sudo password before running a `sudo` command. */
export const SudoRequestMessageSchema = z
  .object({
    type: z.literal("sudo:request"),
    requestId: z.string(),
    command: z.string(),
  })
  .passthrough();
export type SudoRequestMessage = z.infer<typeof SudoRequestMessageSchema>;

export const ApprovalServerMessageSchema = z.discriminatedUnion("type", [
  ToolRequestMessageSchema,
  ToolResultMessageSchema,
  SudoRequestMessageSchema,
]);
export type ApprovalServerMessage = z.infer<typeof ApprovalServerMessageSchema>;
export type ApprovalServerMessageType = ApprovalServerMessage["type"];

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

/** Initial bearer-token handshake from the frontend. */
export const AuthMessageSchema = z
  .object({
    type: z.literal("auth"),
    token: z.string(),
  })
  .passthrough();
export type AuthMessage = z.infer<typeof AuthMessageSchema>;

export const ToolApproveMessageSchema = z
  .object({
    type: z.literal("tool:approve"),
    toolCallId: z.string(),
  })
  .passthrough();
export type ToolApproveMessage = z.infer<typeof ToolApproveMessageSchema>;

export const ToolApproveAllRemainingMessageSchema = z
  .object({
    type: z.literal("tool:approve-all-remaining"),
    toolCallId: z.string(),
  })
  .passthrough();
export type ToolApproveAllRemainingMessage = z.infer<
  typeof ToolApproveAllRemainingMessageSchema
>;

/** Approve this call AND every subsequent non-destructive tool call until
 *  the user sends their next message. The flag is cleared at the start of
 *  every new `/api/chat` request. Destructive-tier calls always re-prompt
 *  regardless of this flag. */
export const ToolApproveAllTurnMessageSchema = z
  .object({
    type: z.literal("tool:approve-all-turn"),
    toolCallId: z.string(),
  })
  .passthrough();
export type ToolApproveAllTurnMessage = z.infer<
  typeof ToolApproveAllTurnMessageSchema
>;

export const ToolDenyMessageSchema = z
  .object({
    type: z.literal("tool:deny"),
    toolCallId: z.string(),
  })
  .passthrough();
export type ToolDenyMessage = z.infer<typeof ToolDenyMessageSchema>;

/** Reply to a `sudo:request`. `password === null` means the user cancelled. */
export const SudoResponseMessageSchema = z
  .object({
    type: z.literal("sudo:response"),
    requestId: z.string(),
    password: z.string().nullable(),
  })
  .passthrough();
export type SudoResponseMessage = z.infer<typeof SudoResponseMessageSchema>;

export const ApprovalClientMessageSchema = z.discriminatedUnion("type", [
  AuthMessageSchema,
  ToolApproveMessageSchema,
  ToolApproveAllRemainingMessageSchema,
  ToolApproveAllTurnMessageSchema,
  ToolDenyMessageSchema,
  SudoResponseMessageSchema,
]);
export type ApprovalClientMessage = z.infer<typeof ApprovalClientMessageSchema>;
export type ApprovalClientMessageType = ApprovalClientMessage["type"];

/** Decision wire types — useful when typing the resolver callback in the
 *  frontend's tool store (see `useToolStore.addPendingApproval`). */
export type ApprovalDecisionType =
  | "tool:approve"
  | "tool:approve-all-remaining"
  | "tool:approve-all-turn"
  | "tool:deny";
