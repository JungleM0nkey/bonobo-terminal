/**
 * Memory Service — Qdrant-backed semantic memory storage and retrieval.
 *
 * Stores conversation fragments, terminal observations, user-requested
 * knowledge, and RAG document chunks in Qdrant for semantic search.
 * Uses Ollama embeddings (via embeddingService) to vectorize content.
 *
 * Degrades gracefully: all methods return empty results when Qdrant or
 * the embedding service is unreachable rather than crashing the server.
 */

import { QdrantClient } from "@qdrant/js-client-rest";
import { embedText } from "./embeddingService.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("memory");

const QDRANT_URL = process.env.QDRANT_URL ?? "http://192.168.30.50:6333";
const COLLECTION_NAME = process.env.QDRANT_COLLECTION ?? "memories";
const VECTOR_SIZE = 1024; // qwen3-embedding:0.6b output dimensions

export interface MemoryEntry {
  id?: string;
  content: string;
  metadata?: {
    source?: string;
    conversationId?: string;
    tags?: string[];
    timestamp?: string;
    [key: string]: unknown;
  };
}

export interface MemorySearchResult {
  id: string;
  content: string;
  score: number;
  metadata?: Record<string, unknown>;
}

let collectionReady = false;

const qdrant = new QdrantClient({ url: QDRANT_URL, timeout: 5000 });

/**
 * Ensure the Qdrant collection exists with the correct vector config.
 * Called lazily on first operation. Idempotent.
 */
async function ensureCollection(): Promise<void> {
  if (collectionReady) return;
  try {
    const collections = await qdrant.getCollections();
    const exists = collections.collections.some((c) => c.name === COLLECTION_NAME);
    if (!exists) {
      await qdrant.createCollection(COLLECTION_NAME, {
        vectors: { size: VECTOR_SIZE, distance: "Cosine" },
      });
      // Create payload indexes for filtering
      await qdrant.createPayloadIndex(COLLECTION_NAME, {
        field_name: "source",
        field_schema: "keyword",
      });
      log.info(`Created Qdrant collection "${COLLECTION_NAME}" (${VECTOR_SIZE}-dim cosine)`);
    }
    collectionReady = true;
  } catch (err) {
    log.error(`Failed to ensure Qdrant collection: ${getErrorMessage(err)}`);
    throw err;
  }
}

class MemoryService {
  readonly name = "Qdrant";

  /**
   * Check if Qdrant is reachable.
   */
  async isAvailable(): Promise<boolean> {
    try {
      await qdrant.getCollections();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Save a memory entry. Returns the ID of the stored entry.
   */
  async save(entry: MemoryEntry): Promise<string> {
    await ensureCollection();

    // Compute embedding via Ollama
    const vector = await embedText(entry.content);
    if (!vector) {
      throw new Error("Embedding service unavailable — cannot save memory");
    }

    const id = entry.id ?? crypto.randomUUID();
    const metadata = {
      source: "conversation",
      tags: [] as string[],
      timestamp: new Date().toISOString(),
      ...entry.metadata,
    };

    await qdrant.upsert(COLLECTION_NAME, {
      wait: true,
      points: [
        {
          id,
          vector,
          payload: {
            content: entry.content,
            ...metadata,
          },
        },
      ],
    });

    return id;
  }

  /**
   * Semantic search over stored memories.
   */
  async search(query: string, limit: number = 10): Promise<MemorySearchResult[]> {
    try {
      await ensureCollection();

      const vector = await embedText(query);
      if (!vector) {
        log.error("Embedding service unavailable — cannot search");
        return [];
      }

      const results = await qdrant.search(COLLECTION_NAME, {
        vector,
        limit,
        with_payload: true,
      });

      return results.map((r) => {
        const payload = (r.payload ?? {}) as Record<string, unknown>;
        const { content, ...metadata } = payload;
        return {
          id: String(r.id),
          content: String(content ?? ""),
          score: r.score,
          metadata,
        };
      });
    } catch (err) {
      log.error(`Qdrant search error: ${getErrorMessage(err)}`);
      return [];
    }
  }

  /**
   * Delete a memory by ID.
   */
  async delete(id: string): Promise<void> {
    try {
      await ensureCollection();
      await qdrant.delete(COLLECTION_NAME, {
        wait: true,
        points: [id],
      });
    } catch (err) {
      // Treat as success if point doesn't exist
      const msg = getErrorMessage(err);
      if (msg.includes("not found")) return;
      throw new Error(`Qdrant delete failed: ${msg}`);
    }
  }

  /**
   * List the N most recent memory entries.
   * Scrolls all points and sorts by timestamp client-side.
   * Fine for datasets under ~10K points — for larger sets, use search instead.
   */
  async listRecent(limit: number = 20): Promise<MemoryEntry[]> {
    try {
      await ensureCollection();

      // Scroll to get points (Qdrant scroll doesn't guarantee order)
      const result = await qdrant.scroll(COLLECTION_NAME, {
        limit: Math.min(limit * 2, 500), // overfetch to account for sort
        with_payload: true,
      });

      const entries = (result.points ?? []).map((p) => {
        const payload = (p.payload ?? {}) as Record<string, unknown>;
        const { content, ...metadata } = payload;
        return {
          id: String(p.id),
          content: String(content ?? ""),
          metadata: metadata as MemoryEntry["metadata"],
        };
      });

      // Sort by timestamp descending, take top N
      entries.sort((a, b) => {
        const ta = a.metadata?.timestamp ?? "";
        const tb = b.metadata?.timestamp ?? "";
        return tb.localeCompare(ta);
      });

      return entries.slice(0, limit);
    } catch (err) {
      log.error(`Qdrant listRecent error: ${getErrorMessage(err)}`);
      return [];
    }
  }
}

export { MemoryService };
export const memoryService = new MemoryService();
