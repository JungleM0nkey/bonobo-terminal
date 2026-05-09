/**
 * Typed approval-channel wire emitters.
 *
 * Wraps the raw `ws.send(JSON.stringify(...))` pattern with payloads
 * narrowed to `ApprovalServerMessage` from `@bonobo/shared-schemas`.
 * Adding a new approval message type is a breaking change that fails
 * to compile until both workspaces handle it.
 */

import type { ServerWebSocket } from "bun";
import type { ApprovalServerMessage } from "@bonobo/shared-schemas";
import type { ApprovalWSData } from "./approvalHandler.js";
import { createLogger } from "../utils/logger.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const log = createLogger("approval");

/** Serialize and send a typed approval message to a single WebSocket. */
export function sendApprovalMessage(
  ws: ServerWebSocket<ApprovalWSData>,
  message: ApprovalServerMessage,
): void {
  try {
    ws.send(JSON.stringify(message));
  } catch (err) {
    log.warn(`ws send failed: ${getErrorMessage(err)}`);
  }
}

/** Broadcast a typed approval message to every WS in the set. */
export function broadcastApprovalMessage(
  connections: Iterable<ServerWebSocket<ApprovalWSData>>,
  message: ApprovalServerMessage,
): void {
  const payload = JSON.stringify(message);
  for (const ws of connections) {
    try {
      ws.send(payload);
    } catch (err) {
      log.warn(`ws send failed: ${getErrorMessage(err)}`);
    }
  }
}
