// ---------------------------------------------------------------------------
// Bun.serve fetch + websocket adapter. Handles:
//   - /ws/terminal/:convId  → PTY channel
//   - /ws/approval/:convId  → tool-call approval channel
//   - everything else       → Hono app
//
// Auth-first gate: the WS connection is upgraded unauthenticated. The very
// first message MUST be `{ type: "auth", token: "..." }` or the socket is
// closed with code 4001. Only after auth do we fire the channel-specific
// `open` handler so handlers can assume an authenticated client.
// ---------------------------------------------------------------------------

import type { Hono } from "hono";
import type { ServerWebSocket, WebSocketHandler } from "bun";

import { validateToken } from "../services/auth.js";
import {
  handleTerminalOpen,
  handleTerminalMessage,
  handleTerminalClose,
  type TerminalWSData,
} from "../ws/terminalHandler.js";
import {
  handleApprovalOpen,
  handleApprovalMessage,
  handleApprovalClose,
  type ApprovalWSData,
} from "../ws/approvalHandler.js";
import {
  handleTerminalSpikeOpen,
  handleTerminalSpikeMessage,
  handleTerminalSpikeClose,
} from "../ws/terminalSpikeHandler.js";

export type WSData = (TerminalWSData | ApprovalWSData) & {
  channel: string;
  authenticated: boolean;
};

/**
 * Narrow a generic WSData socket to a channel-specific type. Safe because
 * WSData is a superset of both TerminalWSData and ApprovalWSData (all share
 * `convId`), and the `channel` discriminant guarantees correctness.
 */
function asTerminalWS(ws: ServerWebSocket<WSData>): ServerWebSocket<TerminalWSData> {
  return ws as unknown as ServerWebSocket<TerminalWSData>;
}
function asApprovalWS(ws: ServerWebSocket<WSData>): ServerWebSocket<ApprovalWSData> {
  return ws as unknown as ServerWebSocket<ApprovalWSData>;
}

const TERMINAL_PATH = /^\/ws\/terminal\/([a-f0-9-]+)$/;
const TERMINAL_SPIKE_PATH = /^\/ws\/terminal-spike\/([a-f0-9-]+)$/;
const APPROVAL_PATH = /^\/ws\/approval\/([a-f0-9-]+)$/;

/**
 * Build the `fetch` handler for Bun.serve. Routes WebSocket upgrades for the
 * two known channels; everything else is forwarded to the Hono app.
 */
export function createFetchHandler(
  app: Hono,
): (
  req: Request,
  server: import("bun").Server<unknown>,
) => Response | Promise<Response> | undefined {
  return (req, server) => {
    const url = new URL(req.url);

    const terminalMatch = url.pathname.match(TERMINAL_PATH);
    if (terminalMatch) {
      const upgraded = server.upgrade(req, {
        data: {
          convId: terminalMatch[1],
          channel: "terminal",
          authenticated: false,
        },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    const terminalSpikeMatch = url.pathname.match(TERMINAL_SPIKE_PATH);
    if (terminalSpikeMatch) {
      const upgraded = server.upgrade(req, {
        data: {
          convId: terminalSpikeMatch[1],
          channel: "terminal-spike",
          authenticated: false,
        },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    const approvalMatch = url.pathname.match(APPROVAL_PATH);
    if (approvalMatch) {
      const upgraded = server.upgrade(req, {
        data: {
          convId: approvalMatch[1],
          channel: "approval",
          authenticated: false,
        },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    return app.fetch(req);
  };
}

/**
 * Coerce a WS message payload into the (string | ArrayBuffer) shape the
 * channel handlers expect. Bun delivers `Buffer` for binary frames; we hand
 * back its underlying ArrayBuffer.
 */
function normalizeMessage(message: string | Buffer | ArrayBuffer): string | ArrayBuffer {
  if (typeof message === "string") return message;
  if (message instanceof ArrayBuffer) return message;
  return (message as Buffer).buffer as ArrayBuffer;
}

/**
 * Try to authenticate the very first message on a WS connection. On success,
 * marks the socket authenticated and fires the channel-specific open handler.
 * Returns true if the message was consumed (auth attempt, success or fail).
 */
function tryAuthenticate(
  ws: ServerWebSocket<WSData>,
  message: string | Buffer | ArrayBuffer,
): boolean {
  const data = ws.data;
  try {
    const text =
      typeof message === "string"
        ? message
        : new TextDecoder().decode(message as unknown as ArrayBuffer);
    const parsed = JSON.parse(text);
    if (parsed.type === "auth" && validateToken(parsed.token)) {
      data.authenticated = true;
      if (data.channel === "terminal") {
        handleTerminalOpen(asTerminalWS(ws));
      } else if (data.channel === "terminal-spike") {
        handleTerminalSpikeOpen(asTerminalWS(ws));
      } else if (data.channel === "approval") {
        handleApprovalOpen(asApprovalWS(ws));
      }
      return true;
    }
  } catch {
    // Failed to parse — fall through to close
  }
  ws.close(4001, "Authentication required");
  return true;
}

export const websocketHandler: WebSocketHandler<WSData> = {
  open(_ws) {
    // Connection accepted but not yet authenticated.
    // The client must send { type: "auth", token: "..." } as the first message.
  },
  message(ws, message) {
    const data = ws.data;
    if (!data.authenticated) {
      tryAuthenticate(ws, message);
      return;
    }
    const msg = normalizeMessage(message);
    if (data.channel === "terminal") {
      handleTerminalMessage(asTerminalWS(ws), msg);
    } else if (data.channel === "terminal-spike") {
      handleTerminalSpikeMessage(asTerminalWS(ws), msg);
    } else if (data.channel === "approval") {
      handleApprovalMessage(asApprovalWS(ws), msg);
    }
  },
  close(ws) {
    const data = ws.data;
    // Only call close handlers if the connection was authenticated
    // (handlers were initialized on the post-auth open hook).
    if (!data.authenticated) return;
    if (data.channel === "terminal") {
      handleTerminalClose(asTerminalWS(ws));
    } else if (data.channel === "terminal-spike") {
      handleTerminalSpikeClose(asTerminalWS(ws));
    } else if (data.channel === "approval") {
      handleApprovalClose(asApprovalWS(ws));
    }
  },
};
