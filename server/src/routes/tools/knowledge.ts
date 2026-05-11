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
import {
  loadKnowledgeConfig,
  validateKnowledgeConfigInput,
  type KnowledgeConfig,
} from "../../config/knowledgeConfig.js";
import { reconfigureKnowledge } from "../../services/knowledge/lifecycle.js";
import { OllamaEmbeddings } from "../../services/knowledge/clients/ollamaEmbeddings.js";
import { QdrantStore, DimensionMismatchError } from "../../services/knowledge/clients/qdrantStore.js";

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

// ── Config endpoints (Phase 2 — runtime reconfigure) ────────────────────────

/** Redact apiKey to "***" before serializing to clients. */
function redactConfig(cfg: KnowledgeConfig): KnowledgeConfig {
  return {
    ...cfg,
    vectorStore: {
      ...cfg.vectorStore,
      apiKey: cfg.vectorStore.apiKey ? "***" : null,
    },
  };
}

/**
 * Probe a candidate config without persisting. Builds throwaway clients,
 * checks `isAvailable()` on the vector store and runs a real `embedQuery`
 * against the embedding host so we capture the actual returned dimension
 * atomically.
 */
async function defaultProbeConfig(cfg: KnowledgeConfig): Promise<{
  vectorStore: { ok: boolean; error?: string; vectorSize?: number };
  embeddings: { ok: boolean; error?: string; model: string; dimensions?: number };
}> {
  const result: {
    vectorStore: { ok: boolean; error?: string; vectorSize?: number };
    embeddings: { ok: boolean; error?: string; model: string; dimensions?: number };
  } = {
    vectorStore: { ok: false },
    embeddings: { ok: false, model: cfg.embeddings.model },
  };

  // Vector store probe.
  try {
    const qdrant = new QdrantStore({
      url: cfg.vectorStore.url,
      collectionName: cfg.vectorStore.collection,
      timeoutMs: cfg.vectorStore.timeoutMs,
      ...(cfg.embeddings.dimensions !== null ? { vectorSize: cfg.embeddings.dimensions } : {}),
    });
    const ok = await qdrant.isAvailable();
    if (!ok) {
      result.vectorStore.error = `unreachable at ${cfg.vectorStore.url}`;
    } else {
      result.vectorStore.ok = true;
      const stats = await qdrant.stats().catch(() => null);
      if (stats?.vectorDimensions) result.vectorStore.vectorSize = stats.vectorDimensions;
    }
  } catch (err) {
    result.vectorStore.error = getErrorMessage(err);
  }

  // Embedding probe — actual embedQuery to capture live dimensions.
  try {
    const embed = new OllamaEmbeddings({
      baseUrl: cfg.embeddings.baseUrl,
      model: cfg.embeddings.model,
      ...(cfg.embeddings.dimensions !== null ? { dimensions: cfg.embeddings.dimensions } : {}),
      timeoutMs: cfg.embeddings.timeoutMs,
      cacheSize: 1,
      maxInputTokens: cfg.embeddings.maxInputTokens,
    });
    const vec = await embed.embedQuery("dim-probe");
    result.embeddings.ok = true;
    result.embeddings.dimensions = vec.length;
  } catch (err) {
    result.embeddings.error = getErrorMessage(err);
  }

  return result;
}

type ProbeFn = typeof defaultProbeConfig;
let _probeFn: ProbeFn = defaultProbeConfig;

/** Test-only — override the probe so route tests don't hit real services. */
export function setProbeConfigForTesting(fn: ProbeFn | null): void {
  _probeFn = fn ?? defaultProbeConfig;
}

function probeConfig(cfg: KnowledgeConfig) {
  return _probeFn(cfg);
}

// GET /knowledge/config — current resolved config (apiKey redacted)
knowledgeRoutes.get("/knowledge/config", (c) => {
  try {
    const cfg = loadKnowledgeConfig();
    return c.json(redactConfig(cfg));
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// POST /knowledge/config/test — probe a candidate config without persisting
knowledgeRoutes.post("/knowledge/config/test", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  let cfg: KnowledgeConfig;
  try {
    cfg = validateKnowledgeConfigInput(body);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 400);
  }
  const result = await probeConfig(cfg);
  return c.json(result);
});

// PUT /knowledge/config — validate, persist, hot-swap
knowledgeRoutes.put("/knowledge/config", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  let cfg: KnowledgeConfig;
  try {
    cfg = validateKnowledgeConfigInput(body);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 400);
  }
  // Re-use the same probe contract as /test so the operator sees the
  // same shape pre- and post-write. Bail with the probe payload on hard
  // failure — we don't want to swap in a broken config.
  const probe = await probeConfig(cfg);
  if (!probe.vectorStore.ok || !probe.embeddings.ok) {
    return c.json({ error: "probe failed", probe }, 422);
  }
  try {
    const { config: applied } = await reconfigureKnowledge(cfg);
    return c.json({ config: redactConfig(applied), probe });
  } catch (err) {
    if (err instanceof DimensionMismatchError) {
      log.warn(`reconfigureKnowledge dimension mismatch: ${err.message}`);
      return c.json(
        {
          error: "dimension mismatch",
          code: "VECTOR_DIM_MISMATCH",
          collection: err.collection,
          existingVectorSize: err.existingVectorSize,
          expectedVectorSize: err.expectedVectorSize,
          pointCount: err.pointCount,
        },
        409,
      );
    }
    log.error(`reconfigureKnowledge failed: ${getErrorMessage(err)}`);
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

export { knowledgeRoutes };
