/**
 * Memory Service — Qdrant-backed semantic memory storage and retrieval.
 *
 * Stores conversation fragments, terminal observations, user-requested
 * knowledge, and RAG document chunks in Qdrant for semantic search.
 * Uses Ollama embeddings (via embeddingService) to vectorize content.
 *
 * Read methods (search, listRecent) degrade gracefully and return empty
 * results when Qdrant is unreachable. Write methods (save, delete) throw
 * on failure so callers can handle errors explicitly.
 */

import { QdrantClient } from "@qdrant/js-client-rest";
import { embedText } from "./embeddingService.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";

const log = createLogger("memory");

const QDRANT_URL = process.env.QDRANT_URL ?? `http://${MELMBOX_HOST}:6333`;
const COLLECTION_NAME = process.env.QDRANT_COLLECTION ?? "memories";
const VECTOR_SIZE = 1024; // pplx-embed-v1-0.6b output dimensions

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
let collectionPromise: Promise<void> | null = null;

const qdrant = new QdrantClient({ url: QDRANT_URL, timeout: 5000 });

/**
 * Ensure the Qdrant collection exists with the correct vector config.
 * Called lazily on first operation. Uses promise deduplication so
 * concurrent callers share a single in-flight createCollection attempt.
 */
async function ensureCollection(): Promise<void> {
  if (collectionReady) return;
  if (!collectionPromise) {
    collectionPromise = doEnsureCollection().finally(() => {
      collectionPromise = null;
    });
  }
  return collectionPromise;
}

async function doEnsureCollection(): Promise<void> {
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
      await qdrant.createPayloadIndex(COLLECTION_NAME, {
        field_name: "tags",
        field_schema: "keyword",
      });
      await qdrant.createPayloadIndex(COLLECTION_NAME, {
        field_name: "timestamp",
        field_schema: "keyword",
      });
      log.info(`Created Qdrant collection "${COLLECTION_NAME}" (${VECTOR_SIZE}-dim cosine)`);
    }
    // Ensure indexes exist on pre-existing collections (idempotent)
    if (exists) {
      await Promise.allSettled([
        qdrant.createPayloadIndex(COLLECTION_NAME, { field_name: "tags", field_schema: "keyword" }),
        qdrant.createPayloadIndex(COLLECTION_NAME, { field_name: "timestamp", field_schema: "keyword" }),
      ]);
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
   * Return collection-level stats from Qdrant for the knowledge map.
   */
  async getCollectionStats(): Promise<{
    collectionName: string;
    host: string;
    pointCount: number;
    segmentCount: number;
    vectorSize: number;
    distance: string;
    diskUsageBytes: number;
  } | null> {
    try {
      const info = await qdrant.getCollection(COLLECTION_NAME);
      // disk_data_size is returned by Qdrant REST but not typed in the JS client
      const rawInfo = info as Record<string, unknown>;
      const diskBytes = typeof rawInfo.disk_data_size === "number" ? rawInfo.disk_data_size : 0;
      return {
        collectionName: COLLECTION_NAME,
        host: QDRANT_URL,
        pointCount: info.points_count ?? 0,
        segmentCount: info.segments_count ?? 0,
        vectorSize: VECTOR_SIZE,
        distance: "Cosine",
        diskUsageBytes: diskBytes,
      };
    } catch (err) {
      log.error(`Failed to get collection stats: ${getErrorMessage(err)}`);
      return null;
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
  async search(query: string, limit: number = 10, filter?: Record<string, unknown>): Promise<MemorySearchResult[]> {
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
        ...(filter ? { filter } : {}),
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
   * Scroll all points matching an optional filter, sort by timestamp desc,
   * and return the top N as MemoryEntry[].
   *
   * Shared implementation for listRecent() and listMemoriesOnly().
   */
  private async _scrollAndSort(
    limit: number,
    filter?: Record<string, unknown>,
  ): Promise<MemoryEntry[]> {
    await ensureCollection();

    type PointRecord = { id: string | number; payload: Record<string, unknown> };
    const allPoints: PointRecord[] = [];
    let nextOffset: string | number | null | undefined = undefined;
    // Use larger pages to reduce network roundtrips (indexed filters make this efficient)
    const PAGE_SIZE = 500;
    const MAX_POINTS = 5000; // safety cap

    do {
      const result = await qdrant.scroll(COLLECTION_NAME, {
        limit: PAGE_SIZE,
        with_payload: true,
        ...(filter ? { filter } : {}),
        ...(nextOffset != null ? { offset: nextOffset } : {}),
      });
      allPoints.push(...((result.points ?? []) as PointRecord[]));
      const rawOffset = result.next_page_offset;
      nextOffset =
        typeof rawOffset === "string" || typeof rawOffset === "number"
          ? rawOffset
          : null;
    } while (nextOffset != null && allPoints.length < MAX_POINTS);

    if (allPoints.length >= MAX_POINTS) {
      log.warn(`_scrollAndSort hit safety cap (${MAX_POINTS} points) — results may be incomplete`);
    }

    const entries = allPoints.map((p) => {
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
  }

  /**
   * List the N most recent memory entries.
   * Scrolls all points and sorts by timestamp client-side.
   * Fine for datasets under ~10K points — for larger sets, use search instead.
   */
  async listRecent(limit: number = 20): Promise<MemoryEntry[]> {
    try {
      return await this._scrollAndSort(limit);
    } catch (err) {
      log.error(`Qdrant listRecent error: ${getErrorMessage(err)}`);
      return [];
    }
  }

  /**
   * Retrieve specific points by their IDs. Used for reassembling document chunks.
   */
  async retrieveByIds(ids: string[]): Promise<Array<{ content: string; chunkIndex: number }>> {
    if (ids.length === 0) return [];
    await ensureCollection();

    const points = await qdrant.retrieve(COLLECTION_NAME, {
      ids,
      with_payload: true,
    });

    return points.map((p) => {
      const payload = (p.payload ?? {}) as Record<string, unknown>;
      return {
        content: String(payload.content ?? ""),
        chunkIndex: typeof payload.chunkIndex === "number" ? payload.chunkIndex : 0,
      };
    });
  }

  /**
   * List recent memory entries, excluding knowledge-base document chunks.
   * Uses a Qdrant filter so doc chunks don't consume result slots.
   */
  async listMemoriesOnly(limit: number = 100): Promise<MemoryEntry[]> {
    try {
      return await this._scrollAndSort(limit, {
        must_not: [
          { key: "tags", match: { value: "knowledge-base" } },
          { key: "tags", match: { value: "session-archive" } },
        ],
      });
    } catch (err) {
      log.error(`Qdrant listMemoriesOnly error: ${getErrorMessage(err)}`);
      return [];
    }
  }
}

export { MemoryService };
export const memoryService = new MemoryService();
