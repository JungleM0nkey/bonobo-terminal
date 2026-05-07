// ---------------------------------------------------------------------------
// SPIKE-ONLY standalone server. Runs the Phase 0 terminal spike WS endpoint
// without booting the full Hono app — bypasses the broken install-pipeline
// imports (remoteModels, screenshots, etc.) so we can validate end-to-end.
// Discard with the worktree.
// ---------------------------------------------------------------------------

import type { ServerWebSocket } from "bun";
import { initAuth, validateToken } from "./services/auth.js";
import {
  handleTerminalSpikeOpen,
  handleTerminalSpikeMessage,
  handleTerminalSpikeClose,
  type TerminalWSData,
} from "./ws/terminalSpikeHandler.js";

interface WSData {
  convId: string;
  authenticated: boolean;
}

const asTermWS = (ws: ServerWebSocket<WSData>) =>
  ws as unknown as ServerWebSocket<TerminalWSData>;

initAuth();

const TERMINAL_SPIKE_PATH = /^\/ws\/terminal-spike\/([a-f0-9-]+)$/;
// Accept the production /ws/terminal/:convId path too so Terminal.tsx can be
// validated end-to-end against this standalone server while the main server
// is broken on the install-pipeline base.
const TERMINAL_PRODUCTION_PATH = /^\/ws\/terminal\/([a-zA-Z0-9-]+)$/;
const port = Number(process.env.SPIKE_PORT) || 3001;

Bun.serve<WSData>({
  port,
  idleTimeout: 255,
  fetch(req, server) {
    const url = new URL(req.url);

    // CORS preflight (Vite proxy may bypass this, but keep for direct testing)
    if (req.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "*",
        },
      });
    }

    // Health probe
    if (url.pathname === "/health") {
      return new Response("spike-ok", {
        headers: { "Content-Type": "text/plain" },
      });
    }

    // /ws/terminal-spike/:convId or /ws/terminal/:convId upgrade
    const m = url.pathname.match(TERMINAL_SPIKE_PATH) ?? url.pathname.match(TERMINAL_PRODUCTION_PATH);
    if (m) {
      const upgraded = server.upgrade(req, {
        data: { convId: m[1], authenticated: false },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    return new Response("Not found", { status: 404 });
  },
  websocket: {
    open(_ws: ServerWebSocket<WSData>) {
      // Wait for auth message
    },
    message(ws: ServerWebSocket<WSData>, message: string | Buffer | ArrayBuffer) {
      const data = ws.data;

      if (!data.authenticated) {
        try {
          const text =
            typeof message === "string"
              ? message
              : new TextDecoder().decode(message as ArrayBuffer);
          const parsed = JSON.parse(text);
          if (parsed.type === "auth" && validateToken(parsed.token)) {
            data.authenticated = true;
            handleTerminalSpikeOpen(asTermWS(ws));
            return;
          }
        } catch { /* fall through to close */ }
        ws.close(4001, "Authentication required");
        return;
      }

      const msg =
        typeof message === "string"
          ? message
          : message instanceof ArrayBuffer
          ? message
          : (message as Buffer).buffer as ArrayBuffer;
      handleTerminalSpikeMessage(asTermWS(ws), msg);
    },
    close(ws: ServerWebSocket<WSData>) {
      handleTerminalSpikeClose(asTermWS(ws));
    },
  },
});

console.log(`\n  Spike WS server listening on :${port}`);
console.log(`  → ws://localhost:${port}/ws/terminal-spike/<conv-uuid>`);
console.log(`  → http://localhost:${port}/health\n`);
