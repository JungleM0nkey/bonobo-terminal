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

const log = createLogger("server");

// 1. Diagnostics subsystem: must precede any other init that may emit on boot
//    (registerProcessHooks + app.startup event live inside this call).
await initDiagnosticsSubsystem(log);

// 2. Synchronous early init (auth, event bridges, scheduled cleanups, LTX wiring)
initEarlySubsystems();

// 2b. Capabilities subsystem. Gated by CAPABILITIES_BOOT_GATE=1 until Phase C
//     consumers are migrated. No-op otherwise — production behavior unchanged.
await initCapabilities(log);

// 3. Fire-and-forget background tasks (llama, MCP, summarizer, models, …)
startBackgroundTasks(log);

// 4. Tool tier drift assertion. MUST run after `./tools/index.js` registration
//    above and BEFORE Bun.serve so a config-broken server never accepts traffic.
runDriftAssertion(log);

// 5. Knowledge subsystem (Qdrant + memory store). Non-fatal on failure.
await initKnowledgeSafe(log);

// 6. HTTP + WebSocket server
const app = buildApp();
const port = Number(process.env.PORT) || 3000;

const server = Bun.serve<WSData>({
  port,
  // Bun's default 10s idle timeout kills SSE streams during slow LLM TTFT.
  idleTimeout: 255,
  fetch: createFetchHandler(app),
  websocket: websocketHandler,
});

const vitePort = process.env.VITE_PORT || 5173;
console.log(`\n  → http://localhost:${vitePort}\n`);

// 7. Graceful shutdown on SIGTERM / SIGINT
const shutdown = createShutdownHandler(server, log);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
