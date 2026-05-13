import { Hono } from "hono";
import { z } from "zod";
import { streamSSE } from "hono/streaming";
import type { ChatMessage, ContentPart } from "../../types/index.js";
import { historySchema } from "../../schemas/chatMessage.js";
import {
  orchestrateChat,
  prepareOrchestration,
} from "../../services/chat/index.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { acquireConversationLock } from "../../utils/conversationLock.js";
import { createDebugDump } from "../../services/debugDumpService.js";
import {
  processUploadedFile,
  checkVisionSupport,
  clampSamplingParams,
  FileUploadError,
} from "../../services/fileUploadService.js";

const log = createLogger("chat");
const chatRoutes = new Hono();

const chatRequestSchema = z.object({
  message: z.string().min(1),
  conversationId: z.string(),
  model: z.string().optional(),
  history: historySchema.optional(),
  /** Explicit project ID — routes artifact tool outputs to this project. */
  projectId: z.string().optional(),
  /** Enable Plan-First Workflow: inject planning instructions into the system prompt. */
  planMode: z.boolean().optional(),
  /** Per-request override for the streaming-round budget. Clamped against
   *  `BONOBO_MAX_ROUNDS_CEILING` in `resolveMaxRounds` (server-side). */
  maxRounds: z.number().int().min(1).max(30).optional(),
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
    message, conversationId, model, history, projectId, planMode, maxRounds,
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
    projectId,
    planMode: planMode ?? false,
  });

  if (!prep.ok) {
    return c.json({ error: prep.error }, 400);
  }

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength, patternsInjected } = prep.result;

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      // Phase C2: request-scoped abort signal — fires on client disconnect so
      // the orchestrator can cancel in-flight LLM fetches and break the round
      // loop within an event tick (vs. waiting for the next writeSSE to throw).
      const clientAbortCtrl = new AbortController();
      let lockReleased = false;
      const releaseLockOnce = () => {
        if (lockReleased) return;
        lockReleased = true;
        try { releaseLock(); } catch { /* best effort */ }
      };
      stream.onAbort(() => {
        clientAbortCtrl.abort(new Error("Client disconnected"));
        releaseLockOnce();
      });
      try {
        await orchestrateChat({
          inputs: {
            messages,
            userMessage: message,
            samplingParams: prep.result.samplingParams,
            model,
            nativeTools,
            tools,
            preset,
            remoteConfig,
            planMode: planMode ?? false,
            maxRounds,
          },
          session: {
            cwd: session.cwd,
            sessionState: session.serialize() || undefined,
            repomap: repomap || undefined,
            sshContext,
            terminalContext,
            memoryContext,
          },
          meta: {
            conversationId,
            logTag: "[chat]",
            writeSSE: async (data) => { await stream.writeSSE({ data }); },
            toolSelectionMeta,
            cliToolContextLength,
            patternsInjected,
            clientAbortSignal: clientAbortCtrl.signal,
          },
        });
      } finally {
        releaseLockOnce();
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
  const planModeRaw = formData.get("planMode");
  const planMode = planModeRaw === "true";
  const maxRoundsRaw = formData.get("maxRounds");
  let maxRounds: number | undefined;
  if (typeof maxRoundsRaw === "string" && maxRoundsRaw.trim()) {
    const n = parseInt(maxRoundsRaw, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 30) maxRounds = n;
  }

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
    planMode,
  });

  if (!prep.ok) {
    return c.json({ error: prep.error }, 400);
  }

  const { messages, tools, preset, remoteConfig, nativeTools, session, repomap, sshContext, terminalContext, memoryContext, toolSelectionMeta, cliToolContextLength, patternsInjected } = prep.result;

  try {
    return streamSSE(c, async (stream) => {
      const releaseLock = await acquireConversationLock(conversationId);
      // Phase C2: request-scoped abort signal — see /chat handler above.
      const clientAbortCtrl = new AbortController();
      let lockReleased = false;
      const releaseLockOnce = () => {
        if (lockReleased) return;
        lockReleased = true;
        try { releaseLock(); } catch { /* best effort */ }
      };
      stream.onAbort(() => {
        clientAbortCtrl.abort(new Error("Client disconnected"));
        releaseLockOnce();
      });
      try {
        await orchestrateChat({
          inputs: {
            messages,
            userMessage: message,
            samplingParams: prep.result.samplingParams,
            model: model ?? undefined,
            nativeTools,
            tools,
            preset,
            remoteConfig,
            planMode,
            uploadedImagePath,
            maxRounds,
          },
          session: {
            cwd: session.cwd,
            sessionState: session.serialize() || undefined,
            repomap: repomap || undefined,
            sshContext,
            terminalContext,
            memoryContext,
          },
          meta: {
            conversationId,
            logTag: "[chat/upload]",
            writeSSE: async (data) => { await stream.writeSSE({ data }); },
            toolSelectionMeta,
            cliToolContextLength,
            patternsInjected,
            clientAbortSignal: clientAbortCtrl.signal,
          },
        });
      } finally {
        releaseLockOnce();
      }
    });
  } catch (err) {
    const errorMsg = getErrorMessage(err);
    log.error(`Chat upload error: ${errorMsg}`, conversationId);
    return c.json({ error: errorMsg }, 502);
  }
});

// POST /api/chat/:convId/debug-dump — save debug dump to server/dumps/ and register in Downloads
chatRoutes.post("/chat/:convId/debug-dump", async (c) => {
  const convId = c.req.param("convId");
  if (!convId || convId.includes("..") || convId.includes("/") || convId.includes("\\")) {
    return c.json({ error: "Invalid conversation ID" }, 400);
  }

  // Optional frontend messages in the body
  let messages: unknown[] = [];
  try {
    const body = await c.req.json();
    if (Array.isArray(body?.messages)) messages = body.messages;
  } catch {
    // No body or invalid JSON — proceed with server-only dump
  }

  const result = await createDebugDump(convId, messages);
  return c.json(result);
});

export { chatRoutes };
