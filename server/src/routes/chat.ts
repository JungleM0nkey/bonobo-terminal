import { Hono } from "hono";
import { z } from "zod";
import { streamSSE } from "hono/streaming";
import type { ChatMessage, ContentPart } from "../types/index.js";
import { historySchema } from "../schemas/chatMessage.js";
import {
  orchestrateChat,
  prepareOrchestration,
} from "../services/chatOrchestrator.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { getTelemetry } from "../services/telemetryCollector.js";

const log = createLogger("chat");
import { getSessionState } from "../services/sessionState.js";
import { llamaManager } from "../services/llamaManager.js";
import { findPreset } from "../config/modelPresets.js";
import { mcpClient } from "../services/mcpClient.js";

const chatRoutes = new Hono();

// Per-conversation mutex to prevent concurrent request corruption
const conversationLocks = new Map<string, Promise<unknown>>();
async function acquireConversationLock(conversationId: string): Promise<() => void> {
  // Read the current tail and synchronously replace it before any await
  const prev = conversationLocks.get(conversationId) ?? Promise.resolve();
  let release!: () => void;
  const next = prev.then(() => new Promise<void>((r) => { release = r; }));
  conversationLocks.set(conversationId, next); // synchronous — no race window
  await prev;
  return () => {
    if (conversationLocks.get(conversationId) === next) {
      conversationLocks.delete(conversationId);
    }
    release();
  };
}

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

const chatRequestSchema = z.object({
  message: z.string().min(1),
  conversationId: z.string(),
  model: z.string().optional(),
  history: historySchema.optional(),
  // Optional sampling parameters
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  min_p: z.number().min(0).max(1).optional(),
  repeat_penalty: z.number().min(0).max(3).optional(),
  seed: z.number().int().optional(),
  top_k: z.number().int().min(0).max(100).optional(),
  presence_penalty: z.number().min(-2).max(3).optional(),
});

// POST /api/chat — sends user message, returns SSE stream
chatRoutes.post("/chat", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = chatRequestSchema.safeParse(body);

  if (!parsed.success) {
    return c.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      400
    );
  }

  const {
    message, conversationId, model, history,
    temperature, top_p, min_p, repeat_penalty, seed,
    top_k, presence_penalty,
  } = parsed.data;
  const samplingParams = {
    temperature, topP: top_p, minP: min_p, repeatPenalty: repeat_penalty, seed,
    topK: top_k, presencePenalty: presence_penalty,
  };

  // Prepare common orchestration context (tools, preset, system prompt, messages)
  const prep = await prepareOrchestration({
    message,
    conversationId,
    model,
    history,
    samplingParams,
  });

  if (!prep.ok) {
    return c.json({ error: prep.error }, 400);
  }

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength } = prep.result;

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      try {
        await orchestrateChat({
          messages,
          conversationId,
          userMessage: message,
          writeSSE: async (data) => { await stream.writeSSE({ data }); },
          tools,
          preset,
          remoteConfig,
          nativeTools,
          samplingParams: prep.result.samplingParams,
          model,
          cwd: session.cwd,
          sessionState: session.serialize() || undefined,
          repomap: repomap || undefined,
          sshContext,
          terminalContext,
          memoryContext,
          logTag: "[chat]",
          toolSelectionMeta,
          cliToolContextLength,
        });
      } finally {
        releaseLock();
      }
    });
  } catch (err) {
    const errorMsg = getErrorMessage(err);
    log.error(`Chat error: ${errorMsg}`, conversationId);
    return c.json({ error: errorMsg }, 502);
  }
});

// POST /api/chat/upload — multipart chat with file attachment (vision)
chatRoutes.post("/chat/upload", async (c) => {
  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Invalid multipart form data" }, 400);
  }

  const message = formData.get("message");
  const conversationId = formData.get("conversationId");
  const model = formData.get("model") as string | null;
  const historyRaw = formData.get("history") as string | null;
  const file = formData.get("file");

  // Optional sampling params from FormData (validated with same ranges as JSON route)
  const rawTemp = formData.get("temperature") ? Number(formData.get("temperature")) : undefined;
  const rawTopP = formData.get("top_p") ? Number(formData.get("top_p")) : undefined;
  const rawMinP = formData.get("min_p") ? Number(formData.get("min_p")) : undefined;
  const rawRepeat = formData.get("repeat_penalty") ? Number(formData.get("repeat_penalty")) : undefined;
  const rawSeed = formData.get("seed") ? Number(formData.get("seed")) : undefined;
  const rawTopK = formData.get("top_k") ? Number(formData.get("top_k")) : undefined;
  const rawPresence = formData.get("presence_penalty") ? Number(formData.get("presence_penalty")) : undefined;

  const clamp = (v: number | undefined, min: number, max: number) =>
    v != null && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;

  const samplingParams = {
    temperature: clamp(rawTemp, 0, 2),
    topP: clamp(rawTopP, 0, 1),
    minP: clamp(rawMinP, 0, 1),
    repeatPenalty: clamp(rawRepeat, 0, 3),
    seed: rawSeed != null && Number.isInteger(rawSeed) ? rawSeed : undefined,
    topK: rawTopK != null && Number.isInteger(rawTopK) ? clamp(rawTopK, 0, 100) : undefined,
    presencePenalty: clamp(rawPresence, -2, 3),
  };

  if (!message || typeof message !== "string" || !message.trim()) {
    return c.json({ error: "message is required" }, 400);
  }
  if (!conversationId || typeof conversationId !== "string") {
    return c.json({ error: "conversationId is required" }, 400);
  }
  if (!file || !(file instanceof File)) {
    return c.json({ error: "file is required" }, 400);
  }

  // Validate file type
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return c.json(
      { error: `Unsupported file type: ${file.type}. Allowed: ${[...ALLOWED_MIME_TYPES].join(", ")}` },
      400
    );
  }

  // Validate file size
  if (file.size > MAX_FILE_SIZE) {
    return c.json(
      { error: `File too large: ${(file.size / 1024 / 1024).toFixed(1)}MB. Max: 10MB` },
      400
    );
  }

  // Parse and validate history if provided (same schema as JSON route)
  let history: ChatMessage[] | undefined;
  if (historyRaw) {
    try {
      const parsed = JSON.parse(historyRaw);
      const result = historySchema.safeParse(parsed);
      if (!result.success) {
        return c.json({ error: "Invalid history format", details: result.error.flatten() }, 400);
      }
      history = result.data;
    } catch {
      return c.json({ error: "Invalid history JSON" }, 400);
    }
  }

  // Base64 encode the file
  const arrayBuffer = await file.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  const dataUrl = `data:${file.type};base64,${base64}`;

  // Build multi-part content (OpenAI vision format)
  const userContent: ContentPart[] = [
    { type: "text", text: message },
    { type: "image_url", image_url: { url: dataUrl } },
  ];

  // Prepare common orchestration context (tools, preset, system prompt, messages)
  const prep = await prepareOrchestration({
    message,
    conversationId,
    model,
    history,
    userContent,
    samplingParams,
  });

  if (!prep.ok) {
    return c.json({ error: prep.error }, 400);
  }

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength } = prep.result;

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      try {
        await orchestrateChat({
          messages,
          conversationId,
          userMessage: message,
          writeSSE: async (data) => { await stream.writeSSE({ data }); },
          tools,
          preset,
          remoteConfig,
          nativeTools,
          samplingParams: prep.result.samplingParams,
          model: model ?? undefined,
          cwd: session.cwd,
          sessionState: session.serialize() || undefined,
          repomap: repomap || undefined,
          sshContext,
          terminalContext,
          memoryContext,
          logTag: "[chat/upload]",
          toolSelectionMeta,
          cliToolContextLength,
        });
      } finally {
        releaseLock();
      }
    });
  } catch (err) {
    const errorMsg = getErrorMessage(err);
    log.error(`Chat upload error: ${errorMsg}`, conversationId);
    return c.json({ error: errorMsg }, 502);
  }
});

// GET /api/chat/:convId/debug-dump — export telemetry + session state for debugging
chatRoutes.get("/chat/:convId/debug-dump", (c) => {
  const convId = c.req.param("convId");

  const requests = getTelemetry(convId);
  const session = getSessionState(convId);
  const config = llamaManager.getConfig();
  const preset = config.activePresetId ? findPreset(config.activePresetId) : null;

  const mcpServers = mcpClient.getCachedTools()
    .map((t) => t.serverName)
    .filter((v, i, a) => a.indexOf(v) === i);

  const dump = {
    version: 1,
    exportedAt: new Date().toISOString(),
    conversation: {
      id: convId,
    },
    sessionState: session.serialize() || null,
    requests,
    config: {
      presetId: preset?.id ?? config.activePresetId ?? "none",
      presetLabel: preset?.label ?? "unknown",
      remote: !!preset?.remote,
      nativeToolCalling: !!preset?.nativeToolCalling || !!preset?.remote,
      contextSize: preset?.contextSize ?? 8192,
      llamaStatus: llamaManager.status,
      llamaPid: llamaManager.pid,
      mcpServersConnected: mcpServers,
    },
  };

  return c.json(dump);
});

export { chatRoutes };
