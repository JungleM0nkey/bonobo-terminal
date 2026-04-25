/**
 * System routes — health, knowledge map, memory graph, and resource metrics.
 *
 * CLI tool routes were extracted to routes/cliTools.ts.
 * Memory graph business logic was extracted to services/memoryGraphService.ts.
 */

import { Hono } from "hono";
import { z } from "zod";
import { chatMessageSchema } from "../schemas/chatMessage.js";
import { getLocalDistro } from "../services/distroDetector.js";
import { collectAllMetrics, getVramUsage, getProcessMemory } from "../services/llama/resourceCollector.js";
import {
  isEmbeddingAvailable,
  getEmbeddingStats,
} from "../services/knowledge/embeddingService.js";
import { memoryService } from "../services/knowledge/memoryService.js";
import { isSummarizerAvailable } from "../services/summarizerService.js";
import { mcpClient } from "../services/mcp/mcpClient.js";
import { llamaManager } from "../services/llama/llamaManager.js";
import { findPreset, isNativeToolCalling } from "../config/modelPresets.js";
import { computePromptBudget } from "../services/chat/contextManager.js";
import { getRegisteredToolNames } from "../services/tools/toolExecutor.js";
import { getLastToolSelection } from "../services/sessionState.js";
import { buildMemoryGraph } from "../services/knowledge/memoryGraphService.js";
import { TOOL_TRIGGERS } from "../services/tools/toolRouter.js";
import {
  CORE_TOOL_DEFINITIONS,
  MEMORY_TOOLS,
  RUN_CODE_TOOLS,
  SUB_AGENT_TOOLS,
  META_TOOLS,
} from "../config/toolDefinitions.js";
import {
  VIDEO_MODELS,
  getActiveVideoModelId,
  setActiveVideoModel,
} from "../config/videoModels.js";
import type { ChatMessage } from "../types/index.js";
import { getTrackedTaskStats } from "../utils/trackedTask.js";

export const systemRoutes = new Hono();

systemRoutes.get("/system/distro", (c) => {
  return c.json({ distro: getLocalDistro() });
});

/** Return the OS username of the server process. */
systemRoutes.get("/system/whoami", (c) => {
  return c.json({ user: process.env.USER ?? "user" });
});

/** Lightweight health check for optional melmbox services. */
systemRoutes.get("/system/services", async (c) => {
  const [embedding, summarizer] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
  ]);
  return c.json({ embedding, summarizer });
});

/** Knowledge map: aggregated view of all knowledge sources and their status. */
systemRoutes.get("/system/knowledge-map", async (c) => {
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

  // Resolve native tool calling: remote presets always support it;
  // local presets need a runtime check against the running server.
  let nativeToolCalling = false;
  if (activePreset?.remote) {
    nativeToolCalling = isNativeToolCalling(activePreset);
  } else if (llamaStatus === "running") {
    nativeToolCalling = await llamaManager.supportsNativeTools();
  }

  const registeredTools = getRegisteredToolNames();

  return c.json({
    llm: {
      status: llamaStatus,
      preset: llamaConfig.activePresetId ?? null,
      presetLabel: activePreset?.label ?? null,
      remote: activePreset?.remote ?? false,
      contextSize: activePreset?.contextSize ?? null,
      nativeToolCalling,
    },
    melmbox: {
      embedding,
      summarizer,
      embeddingModel: process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0",
      summarizerModel: process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M",
      embeddingStats: embeddingStats ?? undefined,
      qdrantStats: qdrantStats ?? undefined,
    },
    mcp: mcpServers.map((name) => ({
      name,
      tools: mcpTools
        .filter((t) => t.serverName === name)
        .map((t) => t.name),
    })),
    tools: {
      registered: registeredTools,
      count: registeredTools.length,
    },
    lastToolSelection: getLastToolSelection(),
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
