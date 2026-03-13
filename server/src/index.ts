// Register all tool implementations
import "./tools/index.js";

import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";
import { chatRoutes } from "./routes/chat.js";
import { conversationRoutes } from "./routes/conversations.js";
import { modelRoutes } from "./routes/models.js";
import { mcpRoutes } from "./routes/mcp.js";
import { sshRoutes } from "./routes/ssh.js";
import { llamaRoutes } from "./routes/llama.js";
import { syntheticRoutes } from "./routes/synthetic.js";
import { systemRoutes } from "./routes/system.js";
import { downloadRoutes } from "./routes/downloads.js";
import { screenshotRoutes } from "./routes/screenshots.js";
import { llamaUpdateRoutes } from "./routes/llamaUpdate.js";
import { llamaManager } from "./services/llamaManager.js";
import { ikLlamaUpdater } from "./services/ikLlamaUpdater.js";
import { downloadManager } from "./services/downloadManager.js";
import {
  handleTerminalOpen,
  handleTerminalMessage,
  handleTerminalClose,
  type TerminalWSData,
} from "./ws/terminalHandler.js";
import {
  handleApprovalOpen,
  handleApprovalMessage,
  handleApprovalClose,
  type ApprovalWSData,
} from "./ws/approvalHandler.js";
import {
  initAuth,
  validateToken,
  extractBearerToken,
} from "./services/auth.js";
import { ptyManager } from "./services/ptyManager.js";
import { sshManager } from "./services/sshManager.js";
import { mcpClient, DEFAULT_MCP_SERVERS } from "./services/mcpClient.js";
import { init as initCliToolLayer } from "./services/cliToolLayer.js";

// ---------------------------------------------------------------------------
// Initialize auth
// ---------------------------------------------------------------------------

initAuth();

// ---------------------------------------------------------------------------
// Connect default MCP servers (fire-and-forget)
// ---------------------------------------------------------------------------

// Auto-start or probe ik_llama.cpp
if (process.env.LLAMA_AUTO_START === "1" || process.env.LLAMA_AUTO_START === "true") {
  console.log("[llama] LLAMA_AUTO_START enabled — starting llama-server");
  llamaManager.start().catch((err) =>
    console.error("[llama] auto-start failed:", err.message),
  );
} else {
  // Just probe to detect if it's already running externally
  llamaManager.probe().catch(() => {});
}

for (const cfg of DEFAULT_MCP_SERVERS) {
  if (cfg.enabled !== false) {
    mcpClient.connect(cfg).catch((err) =>
      console.warn(`[mcp] failed to connect "${cfg.name}":`, err.message)
    );
  }
}

// CLI tool layer (ocli/mcp2cli) — fire-and-forget
initCliToolLayer().catch((err) =>
  console.warn("[cli-layer] init failed:", err.message ?? err),
);

// Fire-and-forget update check for ik_llama.cpp binary
ikLlamaUpdater.checkForUpdates().catch((err) =>
  console.warn("[updater] startup check failed:", err.message ?? err),
);

// ---------------------------------------------------------------------------
// Hono app
// ---------------------------------------------------------------------------

const app = new Hono();

const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";

app.use("*", logger());
app.use(
  "/api/*",
  cors({
    origin: corsOrigin,
    allowMethods: ["GET", "POST", "PUT", "DELETE"],
  })
);

// Auth middleware — all /api/* routes require Bearer token
// Exception: /api/llama/config is public so the frontend can auto-fill the dev token
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/llama/config") {
    return next();
  }
  const authToken = extractBearerToken(c.req.header("Authorization"));
  if (!validateToken(authToken)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

// Health check (no auth required)
app.get("/health", (c) => c.json({ status: "ok" }));

// API routes
app.route("/api", chatRoutes);
app.route("/api", conversationRoutes);
app.route("/api", modelRoutes);
app.route("/api", mcpRoutes);
app.route("/api", sshRoutes);
app.route("/api", llamaRoutes);
app.route("/api", syntheticRoutes);
app.route("/api", systemRoutes);
app.route("/api", downloadRoutes);
app.route("/api", screenshotRoutes);
app.route("/api", llamaUpdateRoutes);

// Serve frontend static files in production (Docker build copies dist → server/public)
app.use("/*", serveStatic({ root: "./public" }));

const port = Number(process.env.PORT) || 3000;

type WSData = (TerminalWSData | ApprovalWSData) & { channel: string; authenticated: boolean };

const server = Bun.serve<WSData>({
  port,
  fetch(req, server) {
    const url = new URL(req.url);

    // WebSocket upgrade for terminal (auth via first message, not URL params)
    const terminalMatch = url.pathname.match(/^\/ws\/terminal\/([a-f0-9-]+)$/);
    if (terminalMatch) {
      const upgraded = server.upgrade(req, {
        data: { convId: terminalMatch[1], channel: "terminal", authenticated: false },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    // WebSocket upgrade for approval (auth via first message, not URL params)
    const approvalMatch = url.pathname.match(/^\/ws\/approval\/([a-f0-9-]+)$/);
    if (approvalMatch) {
      const upgraded = server.upgrade(req, {
        data: { convId: approvalMatch[1], channel: "approval", authenticated: false },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    // All other requests go to Hono
    return app.fetch(req);
  },
  websocket: {
    open(ws) {
      // Connection accepted but not yet authenticated.
      // The client must send { type: "auth", token: "..." } as the first message.
    },
    message(ws, message) {
      const data = ws.data as WSData;

      // --- Auth-first gate: first message must be an auth message ---
      if (!data.authenticated) {
        try {
          const text = typeof message === "string" ? message : new TextDecoder().decode(message as ArrayBuffer);
          const parsed = JSON.parse(text);
          if (parsed.type === "auth" && validateToken(parsed.token)) {
            data.authenticated = true;
            // Now that auth succeeded, fire the channel-specific open handler
            if (data.channel === "terminal") {
              handleTerminalOpen(ws as any);
            } else if (data.channel === "approval") {
              handleApprovalOpen(ws as any);
            }
            return;
          }
        } catch {
          // Failed to parse — fall through to close
        }
        ws.close(4001, "Authentication required");
        return;
      }

      // --- Authenticated: forward to the appropriate handler ---
      const msg =
        typeof message === "string"
          ? message
          : message instanceof ArrayBuffer
            ? message
            : ((message as Buffer).buffer as ArrayBuffer);
      if (data.channel === "terminal") {
        handleTerminalMessage(ws as any, msg);
      } else if (data.channel === "approval") {
        handleApprovalMessage(ws as any, msg);
      }
    },
    close(ws) {
      const data = ws.data as WSData;
      // Only call close handlers if the connection was authenticated (handlers were initialized)
      if (data.authenticated) {
        if (data.channel === "terminal") {
          handleTerminalClose(ws as any);
        } else if (data.channel === "approval") {
          handleApprovalClose(ws as any);
        }
      }
    },
  },
});

console.log(`Bonobo Terminal server running on :${server.port}`);

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

async function shutdown() {
  console.log("\nShutting down...");
  ptyManager.destroyAll();
  llamaManager.destroy();
  sshManager.disconnectAll().catch(() => {});
  mcpClient.disconnectAll().catch(() => {});
  downloadManager.destroy();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
