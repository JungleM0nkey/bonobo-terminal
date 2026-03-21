import { Hono } from "hono";
import { createLogger } from "../utils/logger.js";
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  deleteDocument,
  listMemories,
  deleteMemory,
  type ChatMessage,
} from "../services/knowledgeService.js";

const log = createLogger("knowledge-routes");

const MAX_FILE_SIZE = 512 * 1024; // 512KB

const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".log",
  ".ts", ".tsx", ".js", ".jsx",
  ".py", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb",
  ".sh", ".bash", ".zsh",
  ".yaml", ".yml", ".toml", ".json", ".xml",
  ".css", ".html", ".sql",
  ".proto", ".graphql", ".vue", ".svelte",
  ".dockerfile",
]);

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}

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
  if (!ALLOWED_EXTENSIONS.has(ext) && ext !== "") {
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
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`Ingest failed: ${msg}`);
    return c.json({ error: msg }, 400);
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
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`Chat export failed: ${msg}`);
    return c.json({ error: msg }, 400);
  }
});

// GET /knowledge/documents — list ingested documents
knowledgeRoutes.get("/knowledge/documents", (c) => {
  try {
    return c.json(listDocuments());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`listDocuments failed: ${msg}`);
    return c.json({ error: msg }, 500);
  }
});

// DELETE /knowledge/documents/:documentId — delete document and all chunks
knowledgeRoutes.delete("/knowledge/documents/:documentId", async (c) => {
  const documentId = c.req.param("documentId");
  try {
    await deleteDocument(documentId);
    return c.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 500);
  }
});

// GET /knowledge/memories — list auto-extracted memories
knowledgeRoutes.get("/knowledge/memories", async (c) => {
  const memories = await listMemories();
  return c.json(memories);
});

// DELETE /knowledge/memories/:id — delete single memory
knowledgeRoutes.delete("/knowledge/memories/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await deleteMemory(id);
    return c.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 500);
  }
});

export { knowledgeRoutes };
