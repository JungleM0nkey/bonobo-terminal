// ---------------------------------------------------------------------------
// Boot-time side effects: subsystem init + fire-and-forget background tasks.
// Everything here is non-fatal; failures log and continue so a broken
// optional service can't prevent the HTTP server from accepting traffic.
// ---------------------------------------------------------------------------

import { createLogger } from "../utils/logger.js";

export { initCapabilities } from "./initCapabilities.js";

type Log = ReturnType<typeof createLogger>;

import { initDiagnostics, getEmitter } from "../services/diagnostics/index.js";
import { registerProcessHooks } from "../services/diagnostics/instrumentation/processHooks.js";
import { attachStalledRoundEmitter } from "../services/chat/diagnostics/stalledRoundLog.js";

import { LIMITS } from "../config/limits.js";
import { MCP_SERVERS } from "../config/mcpServers.js";
import { assertNoToolTierDrift } from "../config/toolDefs/driftAssertion.js";
import { assertNoRecommendedModelDrift } from "../services/onboarding/recommendedModels.js";

import { initAuth } from "../services/auth.js";
import { ikLlamaUpdater, llamaManager } from "../services/llama/index.js";
import { ltxService } from "../services/ltx/index.js";
import { mcpClient } from "../services/mcp/mcpClient.js";
import { wireKnowledgeMapBridges } from "../services/knowledgeMapEvents.js";
import { migrateModelsToSubdirs, reconcileModels } from "../services/modelPortal.js";
import { startModelsWatcher } from "../services/modelsWatcher.js";
import { seedCuratedRemoteModels } from "../services/remoteModels/index.js";
import { screenshotManager } from "../services/screenshots/index.js";
import { initSkillSubsystem } from "../services/skills/skillBootstrap.js";
import { initLocalSummarizer } from "../services/summarizer/index.js";
import { resumeOrphans as resumeInstallOrphans } from "../services/modelPortal/installPipeline/index.js";
import { init as initCliToolLayer } from "../services/tools/cliToolLayer.js";
import { initSshHostTriggers } from "../services/tools/toolRouter.js";
import { initKnowledge } from "../services/knowledge/lifecycle.js";
import { reconcilePendingMoves } from "../services/stores/cwdMoveMarker.js";

/**
 * Initialise the diagnostics subsystem and register the top-level error
 * hooks. Must run AFTER `installConsoleCapture()` (so console writes have
 * already been intercepted by the log ring) and BEFORE any other subsystem
 * init that might emit (`initEarlySubsystems`, `startBackgroundTasks`).
 *
 * Failure here is non-fatal — the subsystem reports init errors through
 * its own logger; downstream `getEmitter()` calls will throw
 * `"diagnostics not initialised"` if the lazy singleton wasn't set up,
 * which is the desired fail-loud behaviour.
 */
export async function initDiagnosticsSubsystem(log: Log): Promise<void> {
  try {
    await initDiagnostics();
    registerProcessHooks();
    // Phase E3 (2026-05-13): fan stalled-round NDJSON entries into the
    // diagnostics events table so live querying can spot bad providers
    // without grepping a separate log.
    attachStalledRoundEmitter((entry) => {
      try {
        getEmitter()({
          kind: "chat.round-stalled",
          level: "warn",
          conversationId: entry.convId,
          durationMs: entry.durationMs,
          attrs: {
            roundNumber: entry.roundNumber,
            requestId: entry.requestId,
            presetId: entry.presetId,
            remote: entry.remote,
            finishReason: entry.finishReason,
            ttftMs: entry.ttftMs,
            lastChunkMs: entry.lastChunkMs,
            streamByteCount: entry.streamByteCount,
            sseEventCount: entry.sseEventCount,
            stallWarnCount: entry.stallWarnCount,
            firstStallTier: entry.firstStallTier,
            gapsMs: entry.gapsMs,
          },
        });
      } catch {
        // diagnostics ingest must never break the chat loop
      }
    });
    try {
      getEmitter()({
        kind: "app.startup",
        level: "info",
        attrs: {
          bunVersion: Bun.version,
          repoSha: process.env.BONOBO_REPO_SHA ?? null,
        },
      });
    } catch (err) {
      log.debug(`diagnostics app.startup emit failed: ${(err as Error).message}`);
    }
  } catch (err) {
    log.warn(
      `Diagnostics subsystem init failed: ${(err as Error).message}. ` +
        `Process error hooks will not record events.`,
    );
  }
}

/**
 * Synchronous, fast subsystem init that must complete before HTTP starts.
 * Anything blocking or slow belongs in `startBackgroundTasks` instead.
 */
export function initEarlySubsystems(): void {
  initAuth();

  // Fan existing events (llamaManager status, modelPortal download complete,
  // mcpClient connect/disconnect) into the knowledge-map SSE channel.
  wireKnowledgeMapBridges();

  screenshotManager.startCleanupScheduler(LIMITS.screenshotsCleanupIntervalHours);

  // Wire LTX heartbeat to llamaManager (decoupled dependency).
  ltxService.setHeartbeat(() => llamaManager.markChunkReceived());

  // Crash recovery: reconcile any project cwd moves that were in flight when
  // the server last shut down (SIGKILL, OOM, host reboot mid-mv). Synchronous
  // and cheap — reads ~/.bonobo-terminal/pending-cwd-moves.json once.
  reconcileCwdMoves();
}

function reconcileCwdMoves(): void {
  try {
    const summary = reconcilePendingMoves();
    if (
      summary.reverted + summary.finalized + summary.ambiguous +
      summary.catastrophic + summary.projectGone > 0
    ) {
      const log = createLogger("startup");
      log.info(
        `cwd-move reconcile: reverted=${summary.reverted} finalized=${summary.finalized} ` +
        `ambiguous=${summary.ambiguous} catastrophic=${summary.catastrophic} projectGone=${summary.projectGone}`,
      );
    }
  } catch (err) {
    const log = createLogger("startup");
    log.warn(`cwd-move reconcile failed: ${err}`);
  }
}

/**
 * Drift assertion: validates JSON `riskTier` against `commandRisk.RISK_TIERS`
 * for every built-in tool. Must run AFTER ./tools/index.js registration (so
 * all tools are loaded) and BEFORE Bun.serve (so a config-broken server
 * never accepts traffic). Exits with sysexits.h EX_CONFIG (78) on drift to
 * distinguish a config error from a generic crash.
 *
 * Escape hatch (dev only): `BONOBO_SKIP_TIER_DRIFT_CHECK=1`. Production
 * (`NODE_ENV=production`) ignores the bypass flag.
 */
export function runDriftAssertion(log: Log): void {
  const skipDriftCheck =
    process.env.NODE_ENV !== "production" &&
    process.env.BONOBO_SKIP_TIER_DRIFT_CHECK === "1";
  if (skipDriftCheck) {
    log.warn(
      "Drift check bypassed via BONOBO_SKIP_TIER_DRIFT_CHECK (dev only) — set NODE_ENV=production or unset BONOBO_SKIP_TIER_DRIFT_CHECK to re-enable",
    );
    return;
  }
  try {
    assertNoToolTierDrift();
  } catch (err) {
    process.stderr.write(`\n${(err as Error).message}\n\n`);
    process.exit(78);
  }
  try {
    assertNoRecommendedModelDrift();
  } catch (err) {
    console.error("[boot] recommended-models drift detected:", (err as Error).message);
    process.exit(78);
  }
}

/**
 * Knowledge subsystem (embedding + vector store + memory store). Failure is
 * non-fatal — Qdrant being down should not prevent boot.
 */
export async function initKnowledgeSafe(log: Log): Promise<void> {
  try {
    await initKnowledge();
  } catch (err) {
    log.warn(
      `Knowledge subsystem init failed (Qdrant likely unreachable): ${(err as Error).message}`,
    );
  }
}

/**
 * All fire-and-forget startup work: llama probe, MCP connects, skill loader,
 * remote-models seed, SSH host triggers, models reconcile + watcher, one-shot
 * subdir migration. Each block manages its own error handling; this function
 * returns synchronously and never throws.
 */
export function startBackgroundTasks(log: Log): void {
  // ik_llama.cpp: auto-start when explicitly requested, otherwise just probe
  // for an externally-managed instance.
  if (
    process.env.LLAMA_AUTO_START === "1" ||
    process.env.LLAMA_AUTO_START === "true"
  ) {
    log.info("LLAMA_AUTO_START enabled — starting llama-server");
    llamaManager
      .start()
      .catch((err) => log.error(`llama auto-start failed: ${err.message}`));
  } else {
    llamaManager
      .probe()
      .catch((err) => log.debug(`llama probe failed: ${err.message}`));
  }

  // Default MCP servers
  for (const cfg of MCP_SERVERS) {
    if (cfg.enabled !== false) {
      mcpClient
        .connect(cfg)
        .catch((err) => log.warn(`mcp failed to connect "${cfg.name}": ${err.message}`));
    }
  }

  // CLI tool layer (ocli/mcp2cli)
  initCliToolLayer().catch((err) =>
    log.warn(`cli-layer init failed: ${err.message ?? err}`),
  );

  // Local summarizer (Granite 4.0 350M via local Ollama)
  initLocalSummarizer().catch((err) =>
    log.warn(`local summarizer init failed: ${err}`),
  );

  // Install pipeline: resume any non-terminal install_runs across restart.
  void resumeInstallOrphans().catch((err) =>
    log.warn(`install pipeline resumeOrphans failed: ${(err as Error).message}`),
  );

  // Skill subsystem (SKILL.md loader + Qdrant import registry).
  // Errors are caught internally; this `.catch` is a belt-and-braces guard.
  initSkillSubsystem().catch((err) => {
    console.error("skill subsystem init error (already caught internally):", err);
  });

  // Remote-models seed — idempotent. Inserts provider rows + carries the
  // curated synthetic|deepinfra|minimax presets into remote_models with
  // enabled=1 on first boot. After Phase 6 cleanup this seed is a no-op.
  try {
    seedCuratedRemoteModels();
  } catch (err) {
    log.warn(
      `remote-models seed failed: ${err instanceof Error ? err.message : err}`,
    );
  }

  // SSH host aliases (~/.ssh/config) → dynamic tool triggers
  initSshHostTriggers().catch((err) =>
    log.warn(`SSH host trigger init failed: ${err}`),
  );

  // Update check for ik_llama.cpp binary
  ikLlamaUpdater
    .checkForUpdates()
    .catch((err) => log.warn(`updater startup check failed: ${err.message ?? err}`));

  scheduleModelsReconcile(log);
  scheduleSubdirMigration(log);
}

/**
 * Reconcile MODELS_DIR against hf-presets.json + installed_models, then start
 * the fs watcher. setImmediate defers the initial walk past server.listen so
 * boot isn't delayed by a large dir. Boot-time orphan-match is a separate
 * sweep because the in-pass matcher only sees rows registered THIS scan.
 */
function scheduleModelsReconcile(log: Log): void {
  setImmediate(() => {
    reconcileModels()
      .then((r) => {
        const changed = r.adopted + r.autoRegistered + r.prunedPresets;
        if (changed > 0 || r.orphans.length > 0) {
          log.info(
            `[models] boot reconcile: adopted=${r.adopted} autoRegistered=${r.autoRegistered} pruned=${r.prunedPresets} residual=${r.orphans.length}`,
          );
        }
        // Pre-existing local/* rows (carried over from a previous session, or
        // rows that failed to match earlier because HF was down) need a
        // separate sweep. Fire-and-forget so a slow SHA pass doesn't delay
        // the file watcher; the matcher is internally serial.
        import("../services/orphanMatcher/index.js")
          .then((m) => m.matchAllOrphans())
          .catch((err) => log.debug(`[models] boot orphan-match failed: ${err}`));
      })
      .catch((err) => log.warn(`[models] boot reconcile failed: ${err}`))
      .finally(() => startModelsWatcher());
  });
}

/**
 * One-shot migration of pre-B-1 bare-path installs into <owner>_<repo>/
 * subdirs. Sentinel-guarded inside `migrateModelsToSubdirs` so it runs at
 * most once; safe to fire-and-forget because it never blocks boot and
 * never touches unrelated rows.
 */
function scheduleSubdirMigration(log: Log): void {
  migrateModelsToSubdirs()
    .then((r) => {
      if (r.migrated || r.failed || r.skipped || r.alreadyMigrated) {
        log.info(
          `[models-migrate] done: migrated=${r.migrated} alreadyMigrated=${r.alreadyMigrated} skipped=${r.skipped} failed=${r.failed}`,
        );
      }
    })
    .catch((err) => log.warn(`[models-migrate] unexpected failure: ${err}`));
}
