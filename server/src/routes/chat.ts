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
import { findPreset, isNativeToolCalling } from "../config/modelPresets.js";
import { mcpClient } from "../services/mcpClient.js";
import { DUMPS_DIR } from "../config/paths.js";
import { downloadManager } from "../services/downloadManager.js";
import { mkdir, writeFile } from "fs/promises";
import { resolve } from "path";
import {
  processUploadedFile,
  checkVisionSupport,
  clampSamplingParams,
  FileUploadError,
} from "../services/fileUploadService.js";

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

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength, patternsInjected } = prep.result;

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
          patternsInjected,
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

  // Clamp sampling params from FormData (same ranges as the JSON route's Zod schema)
  const samplingParams = clampSamplingParams(formData);

  if (!message || typeof message !== "string" || !message.trim()) {
    return c.json({ error: "message is required" }, 400);
  }
  if (!conversationId || typeof conversationId !== "string") {
    return c.json({ error: "conversationId is required" }, 400);
  }
  if (!file || !(file instanceof File)) {
    return c.json({ error: "file is required" }, 400);
  }

  // Check if the active model supports vision/image input
  const visionCheck = checkVisionSupport(model);
  const nativeVision = visionCheck?.supported ?? false;

  // Validate, encode, and persist the uploaded file
  let processed: Awaited<ReturnType<typeof processUploadedFile>>;
  try {
    processed = await processUploadedFile(file, conversationId);
  } catch (err) {
    if (err instanceof FileUploadError) {
      return c.json({ error: err.message }, 400);
    }
    throw err;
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

  const uploadedImagePath = processed.tempPath;

  // Build user content based on vision capability:
  // - Native vision: multi-part content with image_url (model sees the image directly)
  // - Delegated vision: text-only message with hint to use analyze_image tool
  let userContent: ContentPart[] | string;
  if (nativeVision) {
    userContent = [
      { type: "text", text: message },
      { type: "image_url", image_url: { url: processed.dataUrl } },
    ];
  } else {
    userContent = message +
      "\n\n[An image was uploaded and saved to disk. Use the analyze_image tool to examine it.]";
  }

  // Prepare common orchestration context (tools, preset, system prompt, messages)
  // For delegated vision: pass the hint-appended message so the model knows about the image.
  const effectiveMessage = nativeVision ? message : (userContent as string);
  const prep = await prepareOrchestration({
    message: effectiveMessage,
    conversationId,
    model,
    history,
    userContent: nativeVision ? (userContent as ContentPart[]) : undefined,
    samplingParams,
    uploadedImagePath,
  });

  if (!prep.ok) {
    return c.json({ error: prep.error }, 400);
  }

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength, patternsInjected } = prep.result;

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
          uploadedImagePath,
          patternsInjected,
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

// ---------------------------------------------------------------------------
// Debug dump message sanitization — strip bloat, keep debugging signal
// ---------------------------------------------------------------------------

const DUMP_TOOL_RESULT_LIMIT = 500;
const DUMP_THINKING_LIMIT = 1000;

/** Replace data:image base64 URLs with a size placeholder. */
function stripBase64Images(content: unknown): unknown {
  if (typeof content === "string") {
    return content.replace(
      /data:image\/([\w+]+);base64,[A-Za-z0-9+/=]+/g,
      (match, format) => {
        const sizeKB = Math.round((match.length * 3) / 4 / 1024);
        return `[base64 image: ~${sizeKB}KB, image/${format}]`;
      },
    );
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (part && typeof part === "object" && part.type === "image_url" && part.image_url?.url) {
        const url = part.image_url.url as string;
        if (url.startsWith("data:image/")) {
          const match = url.match(/^data:image\/([\w+]+);base64,/);
          const format = match?.[1] ?? "unknown";
          const sizeKB = Math.round((url.length * 3) / 4 / 1024);
          return { ...part, image_url: { url: `[base64 image: ~${sizeKB}KB, image/${format}]` } };
        }
      }
      return part;
    });
  }
  return content;
}

/** Truncate a string with a suffix showing how much was cut. */
function truncateWithSuffix(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.length - limit;
  return text.slice(0, limit) + `\n[... truncated ${cut.toLocaleString()} chars]`;
}

/** Sanitize messages for dump export — reduce bloat while preserving debugging signal. */
function sanitizeMessagesForDump(messages: unknown[]): unknown[] {
  return messages.map((msg) => {
    const m = msg as Record<string, unknown>;
    const out = { ...m };

    // Strip base64 images from content
    if (out.content) out.content = stripBase64Images(out.content);

    // Truncate thinking text
    if (typeof out.thinking === "string" && out.thinking.length > DUMP_THINKING_LIMIT) {
      out.thinking = truncateWithSuffix(out.thinking, DUMP_THINKING_LIMIT);
    }

    // Truncate inline tool call results
    if (Array.isArray(out.inlineToolCalls)) {
      out.inlineToolCalls = (out.inlineToolCalls as Record<string, unknown>[]).map((tc) => {
        if (typeof tc.result === "string" && tc.result.length > DUMP_TOOL_RESULT_LIMIT) {
          return { ...tc, result: truncateWithSuffix(tc.result, DUMP_TOOL_RESULT_LIMIT) };
        }
        return tc;
      });
    }

    return out;
  });
}

// POST /api/chat/:convId/debug-dump — save debug dump to server/dumps/ and register in Downloads
chatRoutes.post("/chat/:convId/debug-dump", async (c) => {
  const convId = c.req.param("convId");
  if (!convId || convId.includes("..") || convId.includes("/") || convId.includes("\\")) {
    return c.json({ error: "Invalid conversation ID" }, 400);
  }

  // Optional frontend messages in the body
  let messages: unknown[] = [];
  let messageCount = 0;
  let firstMessageAt: string | null = null;
  let lastMessageAt: string | null = null;
  try {
    const body = await c.req.json();
    if (Array.isArray(body?.messages)) {
      messages = body.messages;
      messageCount = messages.length;
      const first = (messages[0] as Record<string, unknown>)?.timestamp;
      const last = (messages[messages.length - 1] as Record<string, unknown>)?.timestamp;
      if (first) firstMessageAt = new Date(first as number).toISOString();
      if (last) lastMessageAt = new Date(last as number).toISOString();
    }
  } catch {
    // No body or invalid JSON — proceed with server-only dump
  }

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
      messageCount,
      firstMessageAt,
      lastMessageAt,
    },
    sessionState: session.serialize() || null,
    requests,
    config: {
      presetId: preset?.id ?? config.activePresetId ?? "none",
      presetLabel: preset?.label ?? "unknown",
      remote: !!preset?.remote,
      nativeToolCalling: preset ? isNativeToolCalling(preset) : false,
      contextSize: preset?.contextSize ?? 8192,
      llamaStatus: llamaManager.status,
      llamaPid: llamaManager.pid,
      mcpServersConnected: mcpServers,
    },
    messages: sanitizeMessagesForDump(messages),
  };

  // Write to server/dumps/
  await mkdir(DUMPS_DIR, { recursive: true });
  const filename = `dump-${convId.slice(0, 8)}-${Date.now()}.json`;
  const destPath = resolve(DUMPS_DIR, filename);
  const content = JSON.stringify(dump, null, 2);
  await writeFile(destPath, content, "utf-8");

  // Register in Downloads tab
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const dlEntry = downloadManager.registerCompleted({
    url: `debug-dump://${convId}`,
    filename,
    destPath,
    totalBytes,
  });

  log.info(`Debug dump saved: ${filename} (${requests.length} requests, ${messageCount} messages)`, convId);

  return c.json({ downloadId: dlEntry.id, filename, path: destPath, totalBytes });
});

export { chatRoutes };
