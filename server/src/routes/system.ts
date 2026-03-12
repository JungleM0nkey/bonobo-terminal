import { Hono } from "hono";
import { getLocalDistro } from "../services/distroDetector.js";
import { isEmbeddingAvailable } from "../services/embeddingService.js";
import { isSummarizerAvailable } from "../services/summarizerService.js";
import { mcpClient } from "../services/mcpClient.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";
import { getRegisteredToolNames } from "../services/toolExecutor.js";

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
