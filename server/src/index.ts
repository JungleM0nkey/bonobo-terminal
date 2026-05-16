// ---------------------------------------------------------------------------
// Server entry point. Composition only — every meaningful unit of behaviour
// lives in `./bootstrap/*`. Boot order matters and is documented inline.
// ---------------------------------------------------------------------------

// Side-effect import: install the global console.* capture hook BEFORE any
// other module runs, so module-load-time console writes also land in the
// Diagnostics log ring. Idempotent; harmless if it runs twice.
import { installConsoleCapture } from "./bootstrap/installConsoleCapture.js";
installConsoleCapture();

// Side-effect import: tool registration. Must precede the drift assertion.
import "./tools/index.js";

import { createLogger } from "./utils/logger.js";

import { buildApp } from "./bootstrap/app.js";
import {
  initCapabilities,
  initDiagnosticsSubsystem,
  initEarlySubsystems,
  initKnowledgeSafe,
  runDriftAssertion,
  startBackgroundTasks,
} from "./bootstrap/startup.js";
import { createShutdownHandler } from "./bootstrap/shutdown.js";
import {
  createFetchHandler,
  websocketHandler,
  type WSData,
} from "./bootstrap/wsRouter.js";
import { registerProjectRunnerShutdown } from "./services/projectRunner/index.js";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const log = createLogger("server");

// 1. Diagnostics subsystem: must precede any other init that may emit on boot
//    (registerProcessHooks + app.startup event live inside this call).
await initDiagnosticsSubsystem(log);

// 2. Synchronous early init (auth, event bridges, scheduled cleanups, LTX wiring)
initEarlySubsystems();

// 2b. Capabilities subsystem. Always runs as of Phase G — seedHostLocal
//     guarantees a usable runtime even when no operator config exists.
await initCapabilities(log);

// 3. Fire-and-forget background tasks (llama, MCP, summarizer, models, …)
startBackgroundTasks(log);

// 4. Tool tier drift assertion. MUST run after `./tools/index.js` registration
//    above and BEFORE Bun.serve so a config-broken server never accepts traffic.
runDriftAssertion(log);

// 5. Knowledge subsystem (Qdrant + memory store). Non-fatal on failure.
await initKnowledgeSafe(log);

// 5b. Register runner-registry shutdown drain. Idempotent; must run before
//     SIGTERM/SIGINT are wired so the handler list is in place.
registerProjectRunnerShutdown();

// 6. HTTP + WebSocket server
const app = buildApp();
const port = Number(process.env.PORT) || 3000;

// Optional HTTPS: when BONOBO_HTTPS=1, read the self-signed cert provisioned
// by `scripts/ensure-tls.ts` and serve TLS. The cert is shared with vite (the
// dev script generates it once, both processes mmap the same files). When
// either file is missing, fall back to HTTP with a warning rather than
// crashing — keeps the dev loop forgiving if the user forgets to run
// `dev:https` first.
const tlsCertPath = join(homedir(), ".bonobo-terminal", "tls", "cert.pem");
const tlsKeyPath = join(homedir(), ".bonobo-terminal", "tls", "key.pem");
const wantHttps = process.env.BONOBO_HTTPS === "1";
const httpsReady = wantHttps && existsSync(tlsCertPath) && existsSync(tlsKeyPath);
if (wantHttps && !httpsReady) {
  log.warn(
    `BONOBO_HTTPS=1 set but cert files missing (${tlsCertPath}). Run 'bun run scripts/ensure-tls.ts' first. Falling back to HTTP.`,
  );
}
const tlsConfig = httpsReady
  ? { cert: readFileSync(tlsCertPath, "utf8"), key: readFileSync(tlsKeyPath, "utf8") }
  : undefined;

const server = Bun.serve<WSData>({
  port,
  // Bun's default 10s idle timeout kills SSE streams during slow LLM TTFT.
  idleTimeout: 255,
  fetch: createFetchHandler(app),
  websocket: websocketHandler,
  ...(tlsConfig ? { tls: tlsConfig } : {}),
});

const vitePort = process.env.VITE_PORT || 5173;
const scheme = httpsReady ? "https" : "http";
console.log(`\n  → ${scheme}://localhost:${vitePort}\n`);

// 7. Graceful shutdown on SIGTERM / SIGINT
const shutdown = createShutdownHandler(server, log);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
