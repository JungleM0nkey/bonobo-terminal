import { Hono } from "hono";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  getDocumentContent,
  deleteDocument,
  listMemories,
  deleteMemory,
  isQdrantAvailable,
  getEmbeddingInfo,
  type ChatMessage,
} from "../../services/knowledge/knowledgeService.js";
import {
  MAX_FILE_SIZE,
  ALLOWED_EXTENSIONS,
  ALLOWED_NO_EXT,
  getExtension,
} from "../_shared/knowledgeUploadRules.js";
import { getEmbeddingStats } from "../../services/knowledge/embeddingService.js";
import { memoryService } from "../../services/knowledge/memoryService.js";

const log = createLogger("knowledge-routes");

const knowledgeRoutes = new Hono();

// POST /knowledge/ingest — upload and ingest a file
knowledgeRoutes.post("/knowledge/ingest", async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;

  if (!file || !(file instanceof File)) {
    return c.json({ error: "No file provided" }, 400);
  }

  if (file.size > MAX_FILE_SIZE) {
    return c.json({ error: `File too large (max ${MAX_FILE_SIZE / 1024}KB)` }, 400);
  }

  const ext = getExtension(file.name);
  if (ext === "") {
    if (!ALLOWED_NO_EXT.has(file.name)) {
      return c.json({ error: "Files without extensions are not supported. Rename with a text extension (.txt, .md)." }, 400);
    }
  } else if (!ALLOWED_EXTENSIONS.has(ext)) {
    return c.json({ error: `Unsupported file type: ${ext}` }, 400);
  }

  let content: string;
  try {
    content = await file.text();
  } catch {
    return c.json({ error: "Could not read file as text" }, 400);
  }

  try {
    const result = await ingestDocument(file.name, content, "document");
    return c.json(result);
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`Ingest failed: ${msg}`);
    const isServerError = /unavailable|qdrant|timeout|embedding|ECONNREFUSED|fetch failed/i.test(msg);
    return c.json({ error: msg }, isServerError ? 503 : 400);
  }
});

// POST /knowledge/ingest-chat — export conversation to knowledge base
knowledgeRoutes.post("/knowledge/ingest-chat", async (c) => {
  let body: { conversationId?: string; messages?: ChatMessage[]; lastN?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!body.conversationId) {
    return c.json({ error: "conversationId is required" }, 400);
  }
  if (!body.messages || !Array.isArray(body.messages) || body.messages.length === 0) {
    return c.json({ error: "messages array is required and must not be empty" }, 400);
  }

  try {
    const result = await ingestChatExport(body.conversationId, body.messages, body.lastN);
    return c.json(result);
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`Chat export failed: ${msg}`);
    const isServerError = /unavailable|qdrant|timeout|embedding|ECONNREFUSED|fetch failed/i.test(msg);
    return c.json({ error: msg }, isServerError ? 503 : 400);
  }
});

// GET /knowledge/documents — list ingested documents
knowledgeRoutes.get("/knowledge/documents", (c) => {
  try {
    return c.json(listDocuments());
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`listDocuments failed: ${msg}`);
    return c.json({ error: msg }, 500);
  }
});

// Validate document ID format (UUID)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /knowledge/documents/:documentId/content — retrieve document content
knowledgeRoutes.get("/knowledge/documents/:documentId/content", async (c) => {
  const documentId = c.req.param("documentId");
  if (!UUID_RE.test(documentId)) return c.json({ error: "Invalid document ID" }, 400);
  try {
    const result = await getDocumentContent(documentId);
    if (!result) return c.json({ error: "Document not found" }, 404);
    return c.json(result);
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`getDocumentContent failed: ${msg}`);
    return c.json({ error: msg }, 500);
  }
});

// DELETE /knowledge/documents/:documentId — delete document and all chunks
knowledgeRoutes.delete("/knowledge/documents/:documentId", async (c) => {
  const documentId = c.req.param("documentId");
  if (!UUID_RE.test(documentId)) return c.json({ error: "Invalid document ID" }, 400);
  try {
    await deleteDocument(documentId);
    return c.json({ ok: true });
  } catch (err) {
    const msg = getErrorMessage(err);
    return c.json({ error: msg }, 500);
  }
});

// GET /knowledge/memories — list auto-extracted memories
knowledgeRoutes.get("/knowledge/memories", async (c) => {
  try {
    const memories = await listMemories();
    return c.json(memories);
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`listMemories failed: ${msg}`);
    return c.json({ error: msg }, 500);
  }
});

// DELETE /knowledge/memories/:id — delete single memory
knowledgeRoutes.delete("/knowledge/memories/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await deleteMemory(id);
    return c.json({ ok: true });
  } catch (err) {
    const msg = getErrorMessage(err);
    return c.json({ error: msg }, 500);
  }
});

// GET /knowledge/status — Qdrant + embedding connectivity and stats
knowledgeRoutes.get("/knowledge/status", async (c) => {
  const [qdrant, embedding, embeddingStats, qdrantStats] = await Promise.all([
    isQdrantAvailable(),
    getEmbeddingInfo(),
    getEmbeddingStats(),
    memoryService.getCollectionStats(),
  ]);
  return c.json({
    qdrant,
    embedding,
    embeddingStats: embeddingStats ?? undefined,
    qdrantStats: qdrantStats ?? undefined,
  });
});

export { knowledgeRoutes };
