import { createLogger } from "../../utils/logger.js";
import { trackedTask } from "../../utils/trackedTask.js";
import { LtxService } from "./service.js";

export type { LtxState, LtxHealth } from "./types.js";
export { LtxService } from "./service.js";

const log = createLogger("ltx-service");

// ---------------------------------------------------------------------------
// Singleton & startup probe
// ---------------------------------------------------------------------------

export const ltxService = new LtxService();

// Startup probe: check if container is already running.
// If ComfyUI is running, adopt it and schedule shutdown.
// If ComfyUI is NOT running, ensure heavy containers (Ollama etc.) are restored
// in case a previous server session stopped them and crashed before cleanup.
ltxService.checkHealth().then((health) => {
  if (health?.status === "ready" || health?.status === "busy") {
    log.info("Adopted running LTX container — scheduling idle shutdown");
    ltxService.adopt(health.status === "busy" ? "busy" : "ready");
    ltxService.scheduleShutdown();
  } else {
    // No LTX running — restore heavy containers if they were left stopped
    trackedTask(ltxService.restoreContainersIfNeeded(), "ltx:restore-containers");
  }
}).catch(() => {
  // ComfyUI unreachable — restore containers defensively
  trackedTask(ltxService.restoreContainersIfNeeded(), "ltx:restore-containers");
});
