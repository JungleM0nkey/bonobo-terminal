// ---------------------------------------------------------------------------
// Graceful shutdown. Single-shot guard, hard 5s deadline, and ordered cleanup
// of sync caches → llama process policy → async (SSH/MCP/knowledge).
// ---------------------------------------------------------------------------

import type { Server } from "bun";
import type { createLogger } from "../utils/logger.js";

import { downloadCoordinator } from "../services/downloadCoordinator/index.js";
import { closeKnowledgeIndex } from "../services/knowledge/knowledgeIndex.js";
import { shutdownKnowledge } from "../services/knowledge/lifecycle.js";
import { llamaManager } from "../services/llama/index.js";
import { mcpClient } from "../services/mcp/mcpClient.js";
import { destroyResourceCollector } from "../services/metrics/resourceCollector.js";
import { ptyManager } from "../services/ptyManager.js";
import { repomapService } from "../services/repomapService.js";
import { screenshotManager } from "../services/screenshots/index.js";
import { sshManager } from "../services/ssh/sshManager.js";
import { closeProjectDb } from "../services/stores/projectStore.js";
import { closeToolResultStore } from "../services/stores/toolResultStore.js";
import { sudoCache } from "../services/sudoCache.js";
import { shutdownLocalSummarizer } from "../services/summarizer/index.js";

type Log = ReturnType<typeof createLogger>;

/**
 * Returns a single-shot shutdown function bound to the running Bun server.
 * Safe to register on multiple signals — re-entry is a no-op.
 */
export function createShutdownHandler(
  server: Server<unknown>,
  log: Log,
): () => Promise<void> {
  let shuttingDown = false;

  return async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("Shutting down...");

    // Hard deadline — if cleanup hangs, force exit.
    const deadline = setTimeout(() => {
      log.error("Shutdown timed out after 5s, forcing exit");
      process.exit(1);
    }, 5000);
    deadline.unref();

    try {
      // Stop accepting new connections immediately.
      server.stop();

      // Sync cleanup
      ptyManager.destroyAll();
      downloadCoordinator.destroy();
      closeToolResultStore();
      closeKnowledgeIndex();
      closeProjectDb();
      destroyResourceCollector();

      // Singleton cache cleanup (hot-reload safe)
      sudoCache.destroy();
      repomapService.destroy();
      screenshotManager.destroy();

      // browserService: no persistent handles to clean up (per-command spawning)

      // llama-server policy:
      //   - dev (hot reload):  detach so the next process can probe + reuse
      //   - production:        kill so no orphaned processes are left behind
      const isDev =
        process.env.NODE_ENV !== "production" &&
        process.env.BUN_ENV !== "production";
      if (isDev) {
        llamaManager.detach();
      } else {
        llamaManager.destroy();
      }

      // Local Ollama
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
  };
}
