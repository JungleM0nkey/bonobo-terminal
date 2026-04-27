// Register all tool implementations
import "./tools/index.js";

import type { ServerWebSocket } from "bun";
import { createLogger } from "./utils/logger.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";
import { chatRoutes } from "./routes/chat/chat.js";
import { conversationRoutes } from "./routes/chat/conversations.js";
import { modelRoutes } from "./routes/models/catalog/models.js";
import { downloadRoutes } from "./routes/models/catalog/downloads.js";
import { llamaRoutes } from "./routes/models/engine/llama.js";
import { llamaUpdateRoutes } from "./routes/models/engine/llamaUpdate.js";
import { syntheticRoutes } from "./routes/models/remote/synthetic.js";
import { agentRoutes } from "./routes/models/agents/agents.js";
import { hfRoutes } from "./routes/models/_deprecated/huggingface.js";
import { hfPresetRoutes } from "./routes/models/_deprecated/hfPresets.js";
import { mcpRoutes } from "./routes/tools/mcp.js";
import { cliToolRoutes } from "./routes/tools/cliTools.js";
import { knowledgeRoutes } from "./routes/tools/knowledge.js";
import { toolboxRoutes } from "./routes/tools/toolbox.js";
import { skillsRoutes } from "./routes/tools/skills.js";
import { systemRoutes } from "./routes/system/system.js";
import { screenshotRoutes } from "./routes/system/screenshots.js";
import { benchmarkRoutes } from "./routes/system/benchmarks.js";
import { vpnGatewayRoutes } from "./routes/system/vpnGateway.js";
import { bonoboUiRoutes } from "./routes/system/bonoboUi.js";
import { projectRoutes } from "./routes/projects/projects.js";
import { profilesRoutes } from "./routes/projects/profiles.js";
import { sshRoutes } from "./routes/infra/ssh.js";
import { mediaRoutes } from "./routes/infra/media.js";
import { initSkillSubsystem } from "./services/skills/skillBootstrap.js";
import { llamaManager, ikLlamaUpdater } from "./services/llama/index.js";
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
import { sshManager } from "./services/ssh/sshManager.js";
import { mcpClient } from "./services/mcp/mcpClient.js";
import { MCP_SERVERS } from "./config/mcpServers.js";
import { init as initCliToolLayer } from "./services/tools/cliToolLayer.js";
import { closeToolResultStore } from "./services/stores/toolResultStore.js";
import { closeKnowledgeIndex } from "./services/knowledge/knowledgeIndex.js";
import { closeProjectDb } from "./services/stores/projectStore.js";
import { destroyResourceCollector } from "./services/metrics/resourceCollector.js";
import { sudoCache } from "./services/sudoCache.js";
import { repomapService } from "./services/repomapService.js";
import { screenshotManager } from "./services/screenshots/index.js";
import { LIMITS } from "./config/limits.js";
import { ltxService } from "./services/ltx/index.js";
import { initLocalSummarizer, shutdownLocalSummarizer } from "./services/summarizer/index.js";
import { initSshHostTriggers } from "./services/tools/toolRouter.js";
import { reconcileModels, migrateModelsToSubdirs } from "./services/modelPortal.js";
import { startModelsWatcher } from "./services/modelsWatcher.js";
import { wireKnowledgeMapBridges } from "./services/knowledgeMapEvents.js";
import { assertNoToolTierDrift } from "./config/toolDefs/driftAssertion.js";
import { initKnowledge, shutdownKnowledge } from "./services/knowledge/lifecycle.js";

const log = createLogger("server");

// ---------------------------------------------------------------------------
// Initialize auth
// ---------------------------------------------------------------------------

initAuth();

// Fan existing events (llamaManager status, modelPortal download complete,
// mcpClient connect/disconnect) into the knowledge-map SSE channel.
wireKnowledgeMapBridges();

// ---------------------------------------------------------------------------
// Screenshot retention policy
// ---------------------------------------------------------------------------

screenshotManager.startCleanupScheduler(LIMITS.screenshotsCleanupIntervalHours);

// ---------------------------------------------------------------------------
// Connect default MCP servers (fire-and-forget)
// ---------------------------------------------------------------------------

// Auto-start or probe ik_llama.cpp
if (process.env.LLAMA_AUTO_START === "1" || process.env.LLAMA_AUTO_START === "true") {
  log.info("LLAMA_AUTO_START enabled — starting llama-server");
  llamaManager.start().catch((err) =>
    log.error(`llama auto-start failed: ${err.message}`),
  );
} else {
  // Just probe to detect if it's already running externally
  llamaManager.probe().catch((err) => log.debug(`llama probe failed: ${err.message}`));
}

// Wire LTX heartbeat to llamaManager (decoupled dependency)
ltxService.setHeartbeat(() => llamaManager.markChunkReceived());

for (const cfg of MCP_SERVERS) {
  if (cfg.enabled !== false) {
    mcpClient.connect(cfg).catch((err) =>
      log.warn(`mcp failed to connect "${cfg.name}": ${err.message}`)
    );
  }
}

// CLI tool layer (ocli/mcp2cli) — fire-and-forget
initCliToolLayer().catch((err) =>
  log.warn(`cli-layer init failed: ${err.message ?? err}`),
);

// Local summarizer (Granite 4.0 350M via local Ollama) — fire-and-forget
initLocalSummarizer().catch((err) =>
  log.warn(`local summarizer init failed: ${err}`),
);

// Skill subsystem (SKILL.md loader + Qdrant import registry) — fire-and-forget
initSkillSubsystem().catch((err) => {
  console.error("skill subsystem init error (already caught internally):", err);
});

// Load SSH host aliases from ~/.ssh/config for dynamic tool triggers
initSshHostTriggers().catch((err) =>
  log.warn(`SSH host trigger init failed: ${err}`),
);

// Fire-and-forget update check for ik_llama.cpp binary
ikLlamaUpdater.checkForUpdates().catch((err) =>
  log.warn(`updater startup check failed: ${err.message ?? err}`),
);

// Background auto-index of MODELS_DIR. On every boot we reconcile the disk
// against hf-presets.json + installed_models, then start an fs.watch that
// keeps them in sync as files are copied/moved/deleted. setImmediate defers
// the initial walk past server.listen so boot isn't delayed by a large dir.
setImmediate(() => {
  reconcileModels()
    .then((r) => {
      const changed = r.adopted + r.autoRegistered + r.prunedPresets;
      if (changed > 0 || r.orphans.length > 0) {
        log.info(
          `[models] boot reconcile: adopted=${r.adopted} autoRegistered=${r.autoRegistered} pruned=${r.prunedPresets} residual=${r.orphans.length}`,
        );
      }
      // Boot-time backfill: in-pass matcher only sees rows registered THIS
      // scan. Pre-existing local/* rows (carried over from a previous
      // session, or rows that failed to match earlier because HF was down)
      // need a separate sweep. Fire-and-forget so a slow SHA pass doesn't
      // delay the file watcher; the matcher is internally serial so it
      // won't compete with itself.
      import("./services/orphanMatcher/index.js")
        .then((m) => m.matchAllOrphans())
        .catch((err) => log.debug(`[models] boot orphan-match failed: ${err}`));
    })
    .catch((err) => log.warn(`[models] boot reconcile failed: ${err}`))
    .finally(() => startModelsWatcher());
});

// One-shot migration of pre-B-1 bare-path installs into <owner>_<repo>/ subdirs.
// Sentinel-guarded (see migrateModelsToSubdirs) so it runs at most once; safe to
// fire-and-forget because it never blocks boot and never touches unrelated rows.
migrateModelsToSubdirs()
  .then((r) => {
    if (r.migrated || r.failed || r.skipped || r.alreadyMigrated) {
      log.info(
        `[models-migrate] done: migrated=${r.migrated} alreadyMigrated=${r.alreadyMigrated} skipped=${r.skipped} failed=${r.failed}`,
      );
    }
  })
  .catch((err) => log.warn(`[models-migrate] unexpected failure: ${err}`));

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
// Media routes also accept ?token= query param (video/img tags can't send headers)
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/llama/config") {
    return next();
  }
  // /api/bonobo-ui/asset/* is served to MF's runtime loader, which can't send Bearer tokens.
  // The proxy uses a server-side Gitea token; the endpoint is effectively public on the LAN.
  if (c.req.path.startsWith("/api/bonobo-ui/asset/")) {
    return next();
  }
  const authToken = extractBearerToken(c.req.header("Authorization"))
    ?? (c.req.path.startsWith("/api/media/") ? c.req.query("token") ?? null : null);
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
app.route("/api", cliToolRoutes);
app.route("/api", downloadRoutes);
app.route("/api", screenshotRoutes);
app.route("/api", llamaUpdateRoutes);
app.route("/api", benchmarkRoutes);
app.route("/api", knowledgeRoutes);
app.route("/api/huggingface", hfRoutes);
app.route("/api", hfPresetRoutes);
app.route("/api", mediaRoutes);
app.route("/api", vpnGatewayRoutes);
app.route("/api", agentRoutes);
app.route("/api", projectRoutes);
app.route("/api", bonoboUiRoutes);
app.route("/api", profilesRoutes);
app.route("/api", toolboxRoutes);
app.route("/api", skillsRoutes);

// Serve frontend static files in production (Docker build copies dist → server/public)
app.use("/*", serveStatic({ root: "./public" }));

const port = Number(process.env.PORT) || 3000;

type WSData = (TerminalWSData | ApprovalWSData) & { channel: string; authenticated: boolean };

/**
 * Narrow a generic WSData socket to a channel-specific type.
 * Safe because WSData is a superset of both TerminalWSData and ApprovalWSData
 * (all share `convId`), and the channel discriminant guarantees correctness.
 */
function asTerminalWS(ws: ServerWebSocket<WSData>): ServerWebSocket<TerminalWSData> {
  return ws as unknown as ServerWebSocket<TerminalWSData>;
}
function asApprovalWS(ws: ServerWebSocket<WSData>): ServerWebSocket<ApprovalWSData> {
  return ws as unknown as ServerWebSocket<ApprovalWSData>;
}

// Drift assertion: validates JSON riskTier vs commandRisk.RISK_TIERS for every
// built-in tool. Must run AFTER ./tools/index.js registration (so all tools are
// loaded) and BEFORE Bun.serve (so a config-broken server never accepts traffic).
// Escape hatch is checked first so the failure log only fires on genuine drift.
const skipDriftCheck =
  process.env.NODE_ENV !== "production" &&
  process.env.BONOBO_SKIP_TIER_DRIFT_CHECK === "1";
if (skipDriftCheck) {
  log.warn(`Drift check bypassed via BONOBO_SKIP_TIER_DRIFT_CHECK (dev only) — set NODE_ENV=production or unset BONOBO_SKIP_TIER_DRIFT_CHECK to re-enable`);
} else {
  try {
    assertNoToolTierDrift();
  } catch (err) {
    process.stderr.write(`\n${(err as Error).message}\n\n`);
    process.exit(78); // sysexits.h EX_CONFIG — distinguishes config error from generic crash.
  }
}

// Initialize knowledge subsystem (embedding + vector store + memory store).
// Failure here is non-fatal — Qdrant being down should not prevent boot.
try {
  await initKnowledge();
} catch (err) {
  log.warn(`Knowledge subsystem init failed (Qdrant likely unreachable): ${(err as Error).message}`);
}

const server = Bun.serve<WSData>({
  port,
  idleTimeout: 255, // seconds; Bun default is 10s which kills SSE streams during slow LLM TTFT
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
    open(_ws) {
      // Connection accepted but not yet authenticated.
      // The client must send { type: "auth", token: "..." } as the first message.
    },
    message(ws, message) {
      const data = ws.data as WSData;

      // --- Auth-first gate: first message must be an auth message ---
      if (!data.authenticated) {
        try {
          const text = typeof message === "string" ? message : new TextDecoder().decode(message as unknown as ArrayBuffer);
          const parsed = JSON.parse(text);
          if (parsed.type === "auth" && validateToken(parsed.token)) {
            data.authenticated = true;
            // Now that auth succeeded, fire the channel-specific open handler
            if (data.channel === "terminal") {
              handleTerminalOpen(asTerminalWS(ws));
            } else if (data.channel === "approval") {
              handleApprovalOpen(asApprovalWS(ws));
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
        handleTerminalMessage(asTerminalWS(ws), msg);
      } else if (data.channel === "approval") {
        handleApprovalMessage(asApprovalWS(ws), msg);
      }
    },
    close(ws) {
      const data = ws.data as WSData;
      // Only call close handlers if the connection was authenticated (handlers were initialized)
      if (data.authenticated) {
        if (data.channel === "terminal") {
          handleTerminalClose(asTerminalWS(ws));
        } else if (data.channel === "approval") {
          handleApprovalClose(asApprovalWS(ws));
        }
      }
    },
  },
});

const vitePort = process.env.VITE_PORT || 5173;
console.log(`\n  → http://localhost:${vitePort}\n`);

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info("Shutting down...");

  // Hard deadline — if cleanup hangs, force exit
  const deadline = setTimeout(() => {
    log.error("Shutdown timed out after 5s, forcing exit");
    process.exit(1);
  }, 5000);
  deadline.unref();

  try {
    // Stop accepting new connections immediately
    server.stop();

    // Immediate cleanup (sync)
    ptyManager.destroyAll();
    downloadManager.destroy();
    closeToolResultStore();
    closeKnowledgeIndex();
    closeProjectDb();
    destroyResourceCollector();

    // Singleton cache cleanup (hot-reload safe)
    sudoCache.destroy();
    repomapService.destroy();
    screenshotManager.destroy();

    // browserService: no persistent handles to clean up (per-command spawning)

    // Process management
    // In dev mode (hot-reload), don't kill llama-server — the new process will probe and reuse it.
    // In production, always kill it to avoid orphaned processes.
    const isDev = process.env.NODE_ENV !== "production" && process.env.BUN_ENV !== "production";
    if (!isDev) {
      llamaManager.destroy();
    } else {
      llamaManager.detach();
    }

    // Local Ollama cleanup
    shutdownLocalSummarizer();

    // Async cleanup — await before exit
    await Promise.allSettled([
      sshManager.disconnectAll(),
      mcpClient.disconnectAll(),
      shutdownKnowledge(),
    ]);
  } catch (err) {
    log.error(`Error during shutdown: ${err}`);
  }

  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
