/**
 * System routes — health, knowledge map, memory graph, and resource metrics.
 *
 * CLI tool routes were extracted to routes/cliTools.ts.
 * Memory graph business logic was extracted to services/memoryGraphService.ts.
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { knowledgeMapEvents } from "../../services/knowledgeMapEvents.js";
import { chatMessageSchema } from "../../schemas/chatMessage.js";
import { getLocalDistro } from "../../services/distroDetector.js";
import { getHostNetwork } from "../../services/system/hostNetwork.js";
import { collectAllMetrics, getVramUsage, getProcessMemory } from "../../services/metrics/resourceCollector.js";
import {
  isEmbeddingAvailable,
  getEmbeddingStats,
} from "../../services/knowledge/embeddingService.js";
import { memoryService } from "../../services/knowledge/memoryService.js";
import { getEmbeddingProvider } from "../../services/knowledge/lifecycle.js";
import { isSummarizerAvailable } from "../../services/summarizer/index.js";
import { mcpClient } from "../../services/mcp/mcpClient.js";
import { llamaManager } from "../../services/llama/index.js";
import { downloadCoordinator } from "../../services/downloadCoordinator/index.js";
import { findPreset, isNativeToolCalling } from "../../config/modelPresets.js";
import { computePromptBudget } from "../../services/chat/index.js";
import { getRegisteredToolNames } from "../../services/tools/toolExecutor.js";
import { getLastToolSelection } from "../../services/sessionState.js";
import { buildMemoryGraph } from "../../services/knowledge/memoryGraphService.js";
import { TOOL_TRIGGERS, DISCOVERABLE_TOOL_NAMES } from "../../services/tools/toolRouter.js";
import {
  CORE_TOOL_DEFINITIONS,
  MEMORY_TOOLS,
  RUN_CODE_TOOLS,
  SUB_AGENT_TOOLS,
  META_TOOLS,
} from "../../config/toolDefinitions.js";
import { jsonValidated } from "../../lib/jsonValidated.js";
import {
  KnowledgeMapResponseSchema,
  type KnowledgeMapResponse,
  type KnowledgeMapToolGroup,
} from "@bonobo/shared-schemas";
import { createLogger } from "../../utils/logger.js";
import {
  VIDEO_MODELS,
  getActiveVideoModelId,
  setActiveVideoModel,
} from "../../config/videoModels.js";
import { getPathsStatus, setModelsDir, PathsConfigError } from "../../config/paths.js";
import { restartModelsWatcher } from "../../services/modelsWatcher.js";
import { reconcileModels } from "../../services/modelPortal.js";
import { ensureSelfSignedCert, getTlsStatus } from "../../services/tls/selfSignedCert.js";
import type { ChatMessage } from "../../types/index.js";
import { getTrackedTaskStats } from "../../utils/trackedTask.js";
import * as telemetry from "../../services/telemetryCollector.js";
import { MAX_ROUNDS, MAX_ROUNDS_CEILING } from "../../services/chat/shared/orchestratorConstants.js";
import {
  snapshotLogs,
  clearLogs,
  getKnownTags,
  getRingCapacity,
  getRingCount,
  getMaxId,
  logRingEvents,
  type LogEntry,
  type LogLevel as LogRingLevel,
} from "../../services/logRing.js";

const log = createLogger("knowledgeMap");

export const systemRoutes = new Hono();

/**
 * Compose the tool taxonomy that drives the knowledge-map tool nodes.
 *
 * The taxonomy is a projection of the runtime tool-router configuration:
 *   - `core`: always-on tools (CORE_TOOL_DEFINITIONS + memory always-on subset + run-code)
 *   - one group per TOOL_TRIGGERS entry (keyword-triggered)
 *   - `meta`: always-on meta tools (find_tool/call_tool/exec_tool_chain)
 *   - `sub-agent`: conditional on !preset.vision
 *   - `discoverable`: tools exposed via find_tool/call_tool but not injected in <tools>
 *
 * Dev assertion: in non-production builds, every tool name emitted here must
 * be in `registeredNames` — a missed `registerTool()` call in a new tool file
 * would surface as a schema-drift warning via the validator downstream.
 */
function buildToolGroups(registeredNames: Set<string>): KnowledgeMapToolGroup[] {
  const alwaysOnMemory = MEMORY_TOOLS.filter(
    (t) => t.name === "save_memory" || t.name === "search_memory",
  );
  const coreTools = [...CORE_TOOL_DEFINITIONS, ...alwaysOnMemory, ...RUN_CODE_TOOLS];

  const groups: KnowledgeMapToolGroup[] = [
    {
      id: "core",
      label: "Core",
      tools: dedupeNames(coreTools),
      alwaysOn: true,
    },
    ...TOOL_TRIGGERS.map((trigger) => ({
      id: trigger.label,
      label: trigger.label,
      tools: dedupeNames(trigger.tools),
      alwaysOn: false,
    })),
    {
      id: "meta",
      label: "Meta",
      tools: dedupeNames(META_TOOLS),
      alwaysOn: true,
      condition: "remote presets only",
    },
    {
      id: "sub-agent",
      label: "Sub-agent",
      tools: dedupeNames(SUB_AGENT_TOOLS),
      alwaysOn: false,
      condition: "when active preset lacks vision",
    },
    {
      id: "discoverable",
      label: "Discoverable",
      tools: [...DISCOVERABLE_TOOL_NAMES],
      alwaysOn: false,
      condition: "via find_tool / call_tool",
    },
  ];

  if (process.env.NODE_ENV !== "production") {
    for (const g of groups) {
      for (const name of g.tools) {
        if (!registeredNames.has(name)) {
          log.warn(
            JSON.stringify({
              event: "knowledge-map-unregistered-tool",
              group: g.id,
              tool: name,
            }),
          );
        }
      }
    }
  }

  return groups;
}

function dedupeNames(tools: Array<{ name: string }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tools) {
    if (!seen.has(t.name)) {
      seen.add(t.name);
      out.push(t.name);
    }
  }
  return out;
}

/**
 * Shared payload builder used by the one-shot `GET /system/knowledge-map`
 * handler and (in Phase B) the SSE subscription endpoint. Returns the full
 * wire shape validated against KnowledgeMapResponseSchema.
 */
export async function buildKnowledgeMapPayload(): Promise<KnowledgeMapResponse> {
  const [embedding, summarizer, embeddingStats, qdrantStats] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
    getEmbeddingStats(),
    memoryService.getCollectionStats(),
  ]);

  const mcpServers = mcpClient.getConnectedServers();
  const mcpTools = mcpClient.getCachedTools();
  const llamaConfig = llamaManager.getConfig();
  const llamaStatus = llamaManager.status;
  const activePreset = llamaConfig.activePresetId
    ? findPreset(llamaConfig.activePresetId)
    : null;

  let nativeToolCalling = false;
  if (activePreset?.remote) {
    nativeToolCalling = isNativeToolCalling(activePreset);
  } else if (llamaStatus === "running") {
    nativeToolCalling = await llamaManager.supportsNativeTools();
  }

  const registeredTools = getRegisteredToolNames();
  const toolGroups = buildToolGroups(new Set(registeredTools));

  return {
    llm: {
      status: llamaStatus,
      preset: llamaConfig.activePresetId ?? null,
      presetLabel: activePreset?.label ?? null,
      remote: activePreset?.remote ?? false,
      provider: activePreset?.provider ?? null,
      contextSize: activePreset?.contextSize ?? null,
      nativeToolCalling,
    },
    melmbox: {
      embedding,
      summarizer,
      embeddingModel: (() => {
        try {
          return getEmbeddingProvider().info.model;
        } catch {
          return process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0";
        }
      })(),
      summarizerModel: process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M",
      embeddingStats: embeddingStats ?? undefined,
      qdrantStats: qdrantStats ?? undefined,
    },
    mcp: mcpServers.map((name) => ({
      name,
      tools: mcpTools.filter((t) => t.serverName === name).map((t) => t.name),
    })),
    tools: {
      registered: registeredTools,
      count: registeredTools.length,
      groups: toolGroups,
    },
    lastToolSelection: getLastToolSelection(),
  };
}

// ── Runtime-configurable paths ─────────────────────────────────────

const SetModelsDirBody = z.object({
  modelsDir: z.string().min(1),
});

/** Current effective models directory + where the value is coming from (env
 *  pin / user config / HOME default). `modelsDirConfigured=false` means the
 *  UI should disable the "Change" action (env var takes precedence). */
systemRoutes.get("/system/paths", (c) => {
  return c.json(getPathsStatus());
});

/** Update the models directory. Validates the path is absolute, not a
 *  protected system location, and is writable; persists to paths.json and
 *  returns the new status. Existing installed models are not relocated —
 *  their modelPath rows continue pointing at the old on-disk location. */
systemRoutes.put("/system/paths/models-dir", async (c) => {
  const parsed = SetModelsDirBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "Invalid body. Expected { modelsDir: string }." }, 400);
  }
  try {
    setModelsDir(parsed.data.modelsDir);
  } catch (err) {
    if (err instanceof PathsConfigError) {
      return c.json({ error: err.message, code: err.code }, 400);
    }
    throw err;
  }
  // Point the fs.watch at the new dir and reconcile its contents into
  // hf-presets.json + installed_models. Both are fire-and-forget — the
  // response returns immediately with the new status, and the watcher /
  // reconcile surface their own errors via the logger.
  restartModelsWatcher();
  void reconcileModels().catch(() => { /* logged inside reconcileModels */ });
  return c.json(getPathsStatus());
});

// ── TLS self-provisioned cert ──────────────────────────────────────

/** Current TLS state for the Settings → Network "TLS Cert" card. Read-only;
 *  pure filesystem + os.networkInterfaces() probe. Safe to poll. */
systemRoutes.get("/system/tls", async (c) => {
  return c.json(await getTlsStatus());
});

const TlsProvisionBody = z.object({
  /** True = rotate (regenerate unconditionally). False/omitted = ensure
   *  (regenerate only when missing/expired/SAN-drifted). */
  rotate: z.boolean().optional(),
});

/** Provision or rotate the self-signed cert from the UI. Files are written
 *  atomically by `ensureSelfSignedCert`; restart of vite + Bun.serve is
 *  required for the change to land in the running listeners (see CLAUDE.md
 *  TLS section). */
systemRoutes.post("/system/tls/provision", async (c) => {
  const parsed = TlsProvisionBody.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Invalid body. Expected { rotate?: boolean }." }, 400);
  }
  try {
    const status = await ensureSelfSignedCert({
      force: parsed.data.rotate === true,
      // Route logs into the structured server logger rather than stdout so
      // they show up in /system/logs alongside other operations.
      log: (msg) => log.info(msg),
    });
    return c.json(status);
  } catch (err) {
    log.error(
      `[tls] provision failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return c.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to provision TLS cert",
      },
      500,
    );
  }
});

/** F4 — lightweight server config that the frontend reads once at boot so
 *  per-conversation overrides clamp to the operator's actual env config
 *  (`BONOBO_MAX_ROUNDS_CEILING`) instead of a hard-coded 30. Bearer-guarded
 *  by the global middleware. */
systemRoutes.get("/system/config", (c) => {
  return c.json({
    maxRoundsDefault: MAX_ROUNDS,
    maxRoundsCeiling: MAX_ROUNDS_CEILING,
  });
});

systemRoutes.get("/system/distro", (c) => {
  return c.json({ distro: getLocalDistro() });
});

/** Return the OS username of the server process. */
systemRoutes.get("/system/whoami", (c) => {
  return c.json({ user: process.env.USER ?? "user" });
});

/** Host network info — interfaces, default gateway, DNS resolvers. Powers
 *  the Network tab's Host Network section above SSH Hosts. Cached server-
 *  side for 5s to absorb tab-switch bursts. */
systemRoutes.get("/system/host-network", async (c) => {
  const payload = await getHostNetwork();
  return c.json(payload);
});

/** Lightweight health check for optional melmbox services. */
systemRoutes.get("/system/services", async (c) => {
  const [embedding, summarizer] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
  ]);
  return c.json({
    embedding,
    summarizer,
    downloads: {
      // Sticky snapshot of the last persist-adapter failure. Null when no
      // failure has happened since process start. Operators compare `at` to
      // wall-clock time to judge staleness.
      lastPersistError: downloadCoordinator.getLastPersistError(),
    },
  });
});

/** Knowledge map: aggregated view of all knowledge sources and their status. */
systemRoutes.get("/system/knowledge-map", async (c) => {
  const payload = await buildKnowledgeMapPayload();
  return jsonValidated(c, KnowledgeMapResponseSchema, payload);
});

/** SSE subscription: sends an initial `snapshot` event, then an `update`
 *  event whenever knowledgeMapEvents fires (debounced 200ms), plus a
 *  `heartbeat` comment every 25s to keep intermediaries alive. A coarse
 *  60s refresh re-emits `update` regardless of events — covers state
 *  that can change without an explicit emit (embedding/Qdrant stats). */
systemRoutes.get("/system/knowledge-map/subscribe", (c) => {
  return streamSSE(c, async (stream) => {
    const DEBOUNCE_MS = 200;
    const HEARTBEAT_MS = 25_000;
    const REFRESH_MS = 60_000;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let refreshTimer: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    async function sendPayload(event: "snapshot" | "update") {
      if (closed) return;
      try {
        const payload = await buildKnowledgeMapPayload();
        const parsed = KnowledgeMapResponseSchema.safeParse(payload);
        if (!parsed.success) {
          log.warn(
            JSON.stringify({
              event: "schema-drift",
              endpoint: "/system/knowledge-map/subscribe",
              direction: "egress",
              issues: parsed.error.issues.slice(0, 3),
            }),
          );
          return; // skip this emission; next event will retry
        }
        await stream.writeSSE({ event, data: JSON.stringify(parsed.data) });
      } catch (err) {
        // If writeSSE throws, the client has disconnected — swallow and let
        // onAbort clean up.
        if (!closed) {
          log.debug(`SSE write failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    function scheduleUpdate() {
      if (closed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void sendPayload("update");
      }, DEBOUNCE_MS);
    }

    const onChange = () => scheduleUpdate();
    knowledgeMapEvents.on("changed", onChange);

    heartbeatTimer = setInterval(() => {
      if (closed) return;
      // SSE comment — ignored by EventSource but keeps proxies from timing out.
      void stream.writeSSE({ data: "", event: "heartbeat" }).catch(() => { /* client gone */ });
    }, HEARTBEAT_MS);

    refreshTimer = setInterval(() => scheduleUpdate(), REFRESH_MS);

    function cleanup() {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (refreshTimer) clearInterval(refreshTimer);
      knowledgeMapEvents.off("changed", onChange);
    }

    // Initial snapshot so the client has state to render immediately.
    await sendPayload("snapshot");

    // Keep the handler alive until the client aborts. Cleanup runs exactly
    // once regardless of whether onAbort fires before or after the await.
    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        cleanup();
        resolve();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Memory graph — 3D visualization (logic in memoryGraphService.ts)
// ---------------------------------------------------------------------------

const memoryGraphSchema = z.object({
  history: z.array(chatMessageSchema),
  currentMessage: z.string().optional(),
  contextSize: z.number().optional(),
});

systemRoutes.post("/system/memory-graph", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = memoryGraphSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid request", details: parsed.error.issues }, 400);
  }

  const { history, currentMessage, contextSize } = parsed.data;

  // Resolve context budget from request, active preset, or default
  const llamaConfig = llamaManager.getConfig();
  const activePreset = llamaConfig.activePresetId
    ? findPreset(llamaConfig.activePresetId)
    : null;
  const ctxSize = contextSize ?? activePreset?.contextSize ?? 131072;
  const contextBudget = computePromptBudget(ctxSize, 4096);

  const result = await buildMemoryGraph(
    history as unknown as ChatMessage[],
    contextBudget,
    currentMessage,
  );
  return c.json(result);
});

// ---------------------------------------------------------------------------
// Memory body lazy-load — used by the 3D-context detail panel after a user
// clicks a memory node. Memory bodies are no longer inlined in the
// /system/memory-graph payload (saved ~2000 chars × N memories per refresh).
// ---------------------------------------------------------------------------

systemRoutes.get("/system/memory/:id", async (c) => {
  const id = c.req.param("id");
  if (!id || id.trim() === "") {
    return c.json({ error: "Missing memory ID" }, 400);
  }

  let available = false;
  try {
    available = await memoryService.isAvailable();
  } catch {
    available = false;
  }
  if (!available) {
    return c.json({ error: "Memory store unavailable" }, 503);
  }

  let entry: Awaited<ReturnType<typeof memoryService.getById>> = null;
  try {
    entry = await memoryService.getById(id);
  } catch (err) {
    log.warn(`memoryService.getById(${id}) failed: ${(err as Error).message}`);
    return c.json({ error: "Memory lookup failed" }, 503);
  }
  if (!entry) {
    return c.json({ error: "Memory not found" }, 404);
  }

  const md = (entry.metadata ?? {}) as Record<string, unknown>;
  const source = typeof md.source === "string" ? md.source : undefined;
  const createdAt =
    typeof md.timestamp === "string"
      ? md.timestamp
      : typeof md.timestamp === "number"
      ? new Date(md.timestamp).toISOString()
      : undefined;

  return c.json({
    id: entry.id ?? id,
    content: entry.content,
    source,
    createdAt,
  });
});

/** Lightweight GPU VRAM + system RAM stats (~20ms). */
systemRoutes.get("/system/vram", async (c) => {
  const pid = llamaManager.pid;

  // Run system-wide + per-process queries in parallel
  const [vram, procMem, meminfo] = await Promise.all([
    getVramUsage(),
    pid ? getProcessMemory(pid) : Promise.resolve(null),
    Bun.file("/proc/meminfo").text().catch(() => ""),
  ]);

  // Quick RAM read from /proc/meminfo
  let ramUsedMB: number | null = null;
  let ramTotalMB: number | null = null;
  const total = meminfo.match(/MemTotal:\s+(\d+)/)?.[1];
  const avail = meminfo.match(/MemAvailable:\s+(\d+)/)?.[1];
  if (total && avail) {
    ramTotalMB = Math.round(parseInt(total, 10) / 1024);
    ramUsedMB = ramTotalMB - Math.round(parseInt(avail, 10) / 1024);
  }

  return c.json({
    ...vram,
    ramUsedMB,
    ramTotalMB,
    modelVramMB: procMem?.vramMB ?? null,
    modelRamMB: procMem?.ramMB ?? null,
  });
});

/** @deprecated Superseded by GET /api/toolbox/tools (2026-04-22). Remove in the release after Phase 2 ships. */
systemRoutes.get("/system/tool-groups", (c) => {
  // Always-on tools (core + memory subset + run_code)
  const alwaysOnNames = [
    ...CORE_TOOL_DEFINITIONS,
    ...MEMORY_TOOLS.filter((t) => t.name === "save_memory" || t.name === "search_memory"),
    ...RUN_CODE_TOOLS,
  ].map((t) => t.name);

  // Keyword-triggered tool groups
  const triggered = TOOL_TRIGGERS.map((trigger) => ({
    label: trigger.label,
    tools: trigger.tools.map((t) => t.name),
  }));

  // Conditional sub-agent tools
  const conditional = [
    {
      label: "sub-agent",
      tools: SUB_AGENT_TOOLS.map((t) => t.name),
      condition: "Active model lacks vision",
    },
  ];

  // Meta-tools (remote models only)
  const meta = {
    label: "meta",
    tools: META_TOOLS.map((t) => t.name),
  };

  return c.json({
    alwaysOn: { label: "core", tools: alwaysOnNames },
    triggered,
    conditional,
    meta,
  });
});

/** Tracked-task counter registry — started/completed/failed per label. */
systemRoutes.get("/system/tracked-tasks", (c) => {
  return c.json({ tasks: getTrackedTaskStats() });
});

/** Live system resource metrics (local + remote hosts). */
systemRoutes.get("/system/resources", async (c) => {
  const payload = await collectAllMetrics();
  return c.json(payload);
});

/**
 * Phase H3 — multi-step finish-rate stats over the in-memory telemetry ring
 * buffer. Best-effort: only the last ~100 turns across all conversations.
 * Useful for ad-hoc "did the rollout move the needle?" checks; not for
 * long-term analytics. The numbers reset when the server restarts.
 *
 * Pass `?conv=<id>` to scope the sample to a single conversation.
 */
/** F2 — reset the in-memory telemetry ring so operators can observe a clean
 *  window after tuning a threshold without a process restart. Bearer-guarded
 *  by the global middleware. */
systemRoutes.post("/system/finish-rate-stats/reset", (c) => {
  const result = telemetry.clearAllTelemetry();
  return c.json({ ok: true, ...result });
});

systemRoutes.get("/system/finish-rate-stats", (c) => {
  const conv = c.req.query("conv");
  const src = conv ? telemetry.getTelemetry(conv) : telemetry.snapshotAllRequests();
  const recent = src.slice(-100);
  const requests = recent.map((r) => ({
    requestId: r.requestId,
    timestamp: r.timestamp,
    roundsUsed: r.roundsUsed,
    maxRoundsHit: r.maxRoundsHit,
    synthesisProducedContent: r.synthesisProducedContent,
    scaffoldHeuristic: r.scaffoldHeuristic,
  }));
  // `completedSampleSize` excludes requests that never reached the Phase H3
  // rollup (in-flight or pre-rollout). Without this, `undefined` would be
  // counted as "not maxRoundsHit" and skew the denominator.
  const completed = requests.filter((r) => r.roundsUsed !== undefined);
  const maxHit = completed.filter((r) => r.maxRoundsHit).length;
  const empty = completed.filter((r) => r.synthesisProducedContent === false).length;
  const scaffold = completed.filter((r) => r.scaffoldHeuristic).length;
  return c.json({
    sampleSize: requests.length,
    completedSampleSize: completed.length,
    maxRoundsHitCount: maxHit,
    emptySynthesisCount: empty,
    scaffoldHeuristicCount: scaffold,
    requests,
  });
});

// ---------------------------------------------------------------------------
// Diagnostics — log ring (stopgap; superseded by the spec'd SQLite-backed
// diagnostics subsystem when it lands).
// ---------------------------------------------------------------------------

const VALID_LEVELS: LogRingLevel[] = ["debug", "info", "warn", "error"];

function parseLevels(raw: string | undefined): LogRingLevel[] | undefined {
  if (!raw) return undefined;
  const out = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is LogRingLevel => (VALID_LEVELS as string[]).includes(s));
  return out.length > 0 ? out : undefined;
}

function parseList(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const out = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return out.length > 0 ? out : undefined;
}

/** Paginated snapshot of recent log entries (newest first).
 *  Query params: `level=info,warn,error` `tag=orchestrator,llama` `convId=...`
 *  `q=substr` `limit=200` `sinceId=12345`. */
systemRoutes.get("/system/logs", (c) => {
  const limitRaw = c.req.query("limit");
  const sinceRaw = c.req.query("sinceId");
  const parsedLimit = limitRaw ? parseInt(limitRaw, 10) : undefined;
  const parsedSince = sinceRaw ? parseInt(sinceRaw, 10) : undefined;
  const entries = snapshotLogs({
    level: parseLevels(c.req.query("level")),
    tag: parseList(c.req.query("tag")),
    convId: c.req.query("convId"),
    q: c.req.query("q"),
    limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    sinceId: Number.isFinite(parsedSince) ? parsedSince : undefined,
  });
  return c.json({ entries });
});

/** Distinct tags seen since boot — drives the Log Viewer's filter dropdown. */
systemRoutes.get("/system/logs/tags", (c) => {
  return c.json({ tags: getKnownTags() });
});

/** Ring metadata — capacity, buffered count, monotonic max id (≈ entries since boot). */
systemRoutes.get("/system/logs/meta", (c) => {
  return c.json({
    capacity: getRingCapacity(),
    count: getRingCount(),
    maxId: getMaxId(),
  });
});

/** Drop every entry from the ring. */
systemRoutes.post("/system/logs/clear", (c) => {
  return c.json({ ok: true, ...clearLogs() });
});

/** SSE live tail. Emits an initial `snapshot` event (last 200 matched
 *  entries, oldest-first so the UI can append) followed by an `entry` event
 *  for each new log line that passes the filter. Heartbeat every 25s. */
systemRoutes.get("/system/logs/stream", (c) => {
  const filter = {
    level: parseLevels(c.req.query("level")),
    tag: parseList(c.req.query("tag")),
    convId: c.req.query("convId"),
    q: c.req.query("q"),
  };
  const matches = (e: LogEntry): boolean => {
    if (filter.level && !filter.level.includes(e.level)) return false;
    if (filter.tag && !filter.tag.includes(e.tag)) return false;
    if (filter.convId && e.convId !== filter.convId) return false;
    if (filter.q) {
      const q = filter.q.toLowerCase();
      if (!e.msg.toLowerCase().includes(q)) return false;
    }
    return true;
  };

  return streamSSE(c, async (stream) => {
    const HEARTBEAT_MS = 25_000;
    let closed = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const onEntry = (entry: LogEntry) => {
      if (closed || !matches(entry)) return;
      void stream
        .writeSSE({ event: "entry", data: JSON.stringify(entry) })
        .catch(() => { /* client gone */ });
    };

    logRingEvents.on("entry", onEntry);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      logRingEvents.off("entry", onEntry);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    };

    // Initial backfill — oldest first so the UI can append in order. We
    // reverse `snapshotLogs` (which returns newest-first).
    const backfill = snapshotLogs({ ...filter, limit: 200 }).reverse();
    await stream.writeSSE({
      event: "snapshot",
      data: JSON.stringify({ entries: backfill }),
    });

    heartbeatTimer = setInterval(() => {
      if (closed) return;
      void stream
        .writeSSE({ data: "", event: "heartbeat" })
        .catch(() => { /* client gone */ });
    }, HEARTBEAT_MS);

    await new Promise<void>((resolve) => {
      stream.onAbort(() => { cleanup(); resolve(); });
    });
  });
});

// ---------------------------------------------------------------------------
// Video model selection
// ---------------------------------------------------------------------------

/** List available video models and which is active. */
systemRoutes.get("/system/video-model", (c) => {
  return c.json({
    models: VIDEO_MODELS,
    activeModelId: getActiveVideoModelId(),
  });
});

/** Open a directory in the OS file manager (xdg-open). */
systemRoutes.post("/system/open-folder", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const { path: dirPath } = body as { path?: string };
  if (!dirPath || typeof dirPath !== "string") {
    return c.json({ error: "path is required" }, 400);
  }

  // Resolve symlinks and validate directory exists
  const { realpath, stat } = await import("node:fs/promises");
  const resolved = await realpath(dirPath).catch(() => null);
  if (!resolved) return c.json({ error: "Path does not exist" }, 400);

  const s = await stat(resolved).catch(() => null);
  if (!s?.isDirectory()) return c.json({ error: "Path is not a directory" }, 400);

  try {
    const proc = Bun.spawn(["xdg-open", resolved], { stdout: "ignore", stderr: "ignore" });
    // Give xdg-open 500ms to fail fast (e.g. command not found)
    const exitCode = await Promise.race([
      proc.exited,
      new Promise<null>((r) => setTimeout(() => r(null), 500)),
    ]);
    if (exitCode !== null && exitCode !== 0) {
      return c.json({ error: "xdg-open failed" }, 500);
    }
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: `Failed to open: ${err}` }, 500);
  }
});

/** Set the active video model. */
systemRoutes.put("/system/video-model", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const { modelId } = body as { modelId?: string };
  if (!modelId) return c.json({ error: "modelId is required" }, 400);
  const ok = setActiveVideoModel(modelId);
  if (!ok) return c.json({ error: `Unknown video model: ${modelId}` }, 400);
  return c.json({ activeModelId: modelId });
});
