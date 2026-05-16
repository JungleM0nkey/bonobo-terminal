// ---------------------------------------------------------------------------
// Hono app construction. Middleware (CORS + auth), API route mounting, and
// the catch-all static handler used by the production Docker image.
// ---------------------------------------------------------------------------

import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";

import { extractBearerToken, validateToken } from "../services/auth.js";

import { chatRoutes } from "../routes/chat/chat.js";
import { conversationRoutes } from "../routes/chat/conversations.js";
import { modelRoutes } from "../routes/models/catalog/models.js";
import { downloadRoutes } from "../routes/models/catalog/downloads.js";
import { installRunsRoutes } from "../routes/models/catalog/installRuns.js";
import { llamaRoutes } from "../routes/models/engine/llama.js";
import { llamaUpdateRoutes } from "../routes/models/engine/llamaUpdate.js";
import { syntheticRoutes } from "../routes/models/remote/synthetic.js";
import { remoteModelsRoutes } from "../routes/models/remote/remoteModels.js";
import { agentRoutes } from "../routes/models/agents/agents.js";
import { hfRoutes } from "../routes/models/_deprecated/huggingface.js";
import { hfPresetRoutes } from "../routes/models/_deprecated/hfPresets.js";
import { mcpRoutes } from "../routes/tools/mcp.js";
import { cliToolRoutes } from "../routes/tools/cliTools.js";
import { knowledgeRoutes } from "../routes/tools/knowledge.js";
import { toolboxRoutes } from "../routes/tools/toolbox.js";
import { skillsRoutes } from "../routes/tools/skills.js";
import { systemRoutes } from "../routes/system/system.js";
import { screenshotRoutes } from "../routes/system/screenshots.js";
import { benchmarkRoutes } from "../routes/system/benchmarks.js";
import { vpnGatewayRoutes } from "../routes/system/vpnGateway.js";
import { bonoboUiRoutes } from "../routes/system/bonoboUi.js";
import { hostRoutes } from "../routes/system/hosts.js";
import { capabilityRoutes } from "../routes/system/capabilities.js";
import { onboardingRoutes } from "../routes/system/onboarding.js";
import { authBootstrapRoutes } from "../routes/system/authBootstrap.js";
import { hostHealthSseRoutes } from "../routes/system/hostHealthSse.js";
import { buildDiagnosticsRoutes } from "../routes/system/diagnostics.js";
import { projectRoutes } from "../routes/projects/projects.js";
import { profilesRoutes } from "../routes/projects/profiles.js";
import { registerProjectRunnerRoutes } from "../routes/projects/projectRunnerRoutes.js";
import { sshRoutes } from "../routes/infra/ssh.js";
import { mediaRoutes } from "../routes/infra/media.js";

const PREVIEW_PROXY_PATH =
  /^\/api\/projects\/[^/]+\/runners\/[^/]+\/preview(\/|$)/;

/**
 * Paths under `/api/*` that bypass Bearer-token validation. Each carries its
 * own justification — public config endpoint, MF runtime asset proxy that
 * can't send headers, the media route family which falls back to a `?token=`
 * query param so plain `<video>` / `<img>` tags work, and the runner preview
 * proxy whose iframe navigations can't attach an Authorization header (the
 * proxy handler enforces its own auth via the `previewToken` carrier).
 *
 * Exported so tests can assert the predicate's bypass shape directly.
 */
export function isPublicApiPath(path: string): boolean {
  // Public so the frontend can auto-fill the dev token before logging in.
  if (path === "/api/llama/config") return true;
  // Module Federation runtime loader can't attach Authorization headers.
  // The proxy uses a server-side Gitea token; effectively LAN-public.
  if (path.startsWith("/api/bonobo-ui/asset/")) return true;
  // AuthStep needs this before a valid token is known — tells the frontend
  // whether the token file exists so it can surface the right error message.
  if (path === "/api/system/auth-bootstrap-status") return true;
  // Runner preview proxy — iframe top-level navigations cannot carry a
  // Bearer header. The proxy handler (`proxyPreviewHttp`) enforces its own
  // auth via the `previewToken` cookie/query carrier, which is the
  // equivalent gate. The sibling `/preview/seal-cookie` POST is intentionally
  // NOT bypassed: the host page calls it with `apiFetch` and needs Bearer.
  if (PREVIEW_PROXY_PATH.test(path) && !path.endsWith("/preview/seal-cookie")) {
    return true;
  }
  return false;
}

export function buildApp(): Hono {
  const app = new Hono();
  const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";

  app.use("*", logger());
  app.use(
    "/api/*",
    cors({
      origin: corsOrigin,
      allowMethods: ["GET", "POST", "PUT", "DELETE"],
    }),
  );

  // Public endpoint — no auth required. Mounted before the auth middleware so
  // the handler is registered first; isPublicApiPath also whitelists the path
  // as a belt-and-suspenders guard.
  app.route("/api", authBootstrapRoutes);

  // Auth middleware — all /api/* routes require Bearer token, with carve-outs
  // documented in `isPublicApiPath` and the media `?token=` query fallback.
  app.use("/api/*", async (c, next) => {
    if (isPublicApiPath(c.req.path)) {
      return next();
    }
    const headerToken = extractBearerToken(c.req.header("Authorization"));
    const queryToken = c.req.path.startsWith("/api/media/")
      ? c.req.query("token") ?? null
      : null;
    const authToken = headerToken ?? queryToken;
    if (!validateToken(authToken)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  });

  // Health check (no auth required)
  app.get("/health", (c) => c.json({ status: "ok" }));

  // Public branding assets — project logo, BMaC avatars, social cards, etc.
  // Lives outside /api/* so it's hot-linkable without an auth token.
  app.use(
    "/branding/*",
    serveStatic({
      root: "../branding",
      rewriteRequestPath: (path) => path.replace(/^\/branding/, ""),
    }),
  );

  // API routes — order is mostly cosmetic; Hono dispatches by path.
  app.route("/api", chatRoutes);
  app.route("/api", conversationRoutes);
  app.route("/api", modelRoutes);
  app.route("/api", mcpRoutes);
  app.route("/api", sshRoutes);
  app.route("/api", llamaRoutes);
  app.route("/api", syntheticRoutes);
  app.route("/api", remoteModelsRoutes);
  app.route("/api", systemRoutes);
  app.route("/api", cliToolRoutes);
  app.route("/api", downloadRoutes);
  app.route("/api", installRunsRoutes);
  app.route("/api", screenshotRoutes);
  app.route("/api", llamaUpdateRoutes);
  app.route("/api", benchmarkRoutes);
  app.route("/api", knowledgeRoutes);
  app.route("/api/huggingface", hfRoutes);
  app.route("/api", hfPresetRoutes);
  app.route("/api", mediaRoutes);
  app.route("/api", vpnGatewayRoutes);
  app.route("/api", agentRoutes);
  app.route("/api", hostRoutes);
  app.route("/api", capabilityRoutes);
  app.route("/api", onboardingRoutes);
  app.route("/api", hostHealthSseRoutes);
  app.route("/api", projectRoutes);
  app.route("/api", bonoboUiRoutes);
  // Runner subsystem — registers absolute /api/projects/:id/{run-configs,runners}/...
  // routes directly on the app. Must precede `profilesRoutes` because that
  // sub-router registers a wildcard `authMiddleware()` (see profiles.ts:7)
  // that — due to Hono's route-order semantics — would otherwise intercept
  // every later /api/* request and reject our public preview paths with 401.
  // Preview-proxy paths are auth-bypassed via `isPublicApiPath` above; the
  // proxy handler itself validates the previewToken carrier.
  registerProjectRunnerRoutes(app);
  app.route("/api", profilesRoutes);
  app.route("/api", toolboxRoutes);
  app.route("/api", skillsRoutes);
  app.route("/api/diagnostics", buildDiagnosticsRoutes());

  // Production: Docker build copies frontend dist → server/public
  app.use("/*", serveStatic({ root: "./public" }));

  return app;
}
