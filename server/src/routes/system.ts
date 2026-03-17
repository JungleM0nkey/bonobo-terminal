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
import { collectAllMetrics } from "../services/resourceCollector.js";
import {
  isEmbeddingAvailable,
} from "../services/embeddingService.js";
import { isSummarizerAvailable } from "../services/summarizerService.js";
import { mcpClient } from "../services/mcpClient.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";
import { computePromptBudget } from "../services/contextManager.js";
import { getRegisteredToolNames } from "../services/toolExecutor.js";
import { buildMemoryGraph } from "../services/memoryGraphService.js";
import type { ChatMessage } from "../types/index.js";

export const systemRoutes = new Hono();

systemRoutes.get("/system/distro", (c) => {
  return c.json({ distro: getLocalDistro() });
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
  const [embedding, summarizer] = await Promise.all([
    isEmbeddingAvailable(),
    isSummarizerAvailable(),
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
    nativeToolCalling = activePreset.nativeToolCalling ?? true;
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
      embeddingModel: process.env.EMBEDDING_MODEL ?? "qwen3-embedding:0.6b",
      summarizerModel: process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M",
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

/** Lightweight GPU VRAM stats (local nvidia-smi only, ~20ms). */
systemRoutes.get("/system/vram", async (c) => {
  try {
    const proc = Bun.spawn(
      ["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
      { stdout: "pipe", stderr: "pipe" },
    );
    const raw = await new Response(proc.stdout).text();
    await proc.exited;
    const parts = raw.trim().split(",").map((s) => parseInt(s.trim(), 10));
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return c.json({ usedMB: parts[0], totalMB: parts[1] });
    }
    return c.json({ usedMB: null, totalMB: null });
  } catch {
    return c.json({ usedMB: null, totalMB: null });
  }
});

/** Live system resource metrics (local + remote hosts). */
systemRoutes.get("/system/resources", async (c) => {
  const payload = await collectAllMetrics();
  return c.json(payload);
});
