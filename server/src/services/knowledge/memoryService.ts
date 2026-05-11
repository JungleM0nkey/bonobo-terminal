/**
 * memoryService — singleton shim for backward compat.
 *
 * @deprecated Public methods delegate to memory/memoryStore via
 * lifecycle.getMemoryStore(). Plan 3 migrates each external caller off this
 * shim; this file deletes when the rg audit returns zero hits.
 *
 * Legacy shapes (MemoryEntry, MemorySearchResult) are kept as exports because
 * call sites import them by name. Internally they are translated to/from the
 * new MemoryRecord / SearchHit shapes inside the shim.
 */

import { getMemoryStore, getVectorStore } from "./lifecycle.js";
import type { MemoryMetadata, SearchFilter } from "./ports/types.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("memory");

// ── Legacy shapes (exported for backward compat) ──────────────────────────────

export interface MemoryEntry {
  id?: string;
  /** Legacy field name. MemoryStore uses `text`. */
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

// ── Shim ──────────────────────────────────────────────────────────────────────

class MemoryServiceShim {
  readonly name = "Qdrant";

  /**
   * Save a memory entry. Translates legacy {content, metadata} → MemoryStore {text, metadata}.
   *
   * metadata.type is REQUIRED per the new MemoryStore contract, but since
   * Phase G hasn't run yet (writers don't set it), default to "fact" here
   * with a warning log so it's visible. Phase G removes this default by
   * updating each writer.
   */
  async save(entry: MemoryEntry): Promise<string> {
    const md = entry.metadata ?? {};
    const type = (md.type as MemoryMetadata["type"] | undefined) ?? "fact";
    if (!md.type) {
      log.debug(`memoryService.save called without metadata.type — defaulting to "fact"`);
    }
    return getMemoryStore().save({
      id: entry.id,
      text: entry.content,
      metadata: { ...md, type } as MemoryMetadata,
    });
  }

  /**
   * Semantic search over stored memories. Translates SearchHit → legacy MemorySearchResult.
   */
  async search(query: string, limit = 10, filter?: SearchFilter): Promise<MemorySearchResult[]> {
    const hits = await getMemoryStore().search(query, limit, filter);
    return hits.map((h) => ({
      id: h.id,
      content: h.text,
      score: h.score,
      metadata: h.metadata as unknown as Record<string, unknown>,
    }));
  }

  /**
   * List memory entries of type "fact" only (excludes document chunks and archives).
   */
  async listMemoriesOnly(limit = 100): Promise<MemoryEntry[]> {
    const records = await getMemoryStore().listMemoriesOnly(limit);
    return records.map((r) => ({
      id: r.id,
      content: r.text,
      metadata: r.metadata as unknown as Record<string, unknown>,
    }));
  }

  /**
   * List the N most recent memory entries (all types).
   */
  async listRecent(limit = 20): Promise<MemoryEntry[]> {
    const records = await getMemoryStore().listRecent(limit);
    return records.map((r) => ({
      id: r.id,
      content: r.text,
      metadata: r.metadata as unknown as Record<string, unknown>,
    }));
  }

  /**
   * Delete a memory by ID.
   */
  async delete(id: string): Promise<void> {
    return getMemoryStore().delete(id);
  }

  /**
   * Delete all records matching the given filter. Returns count deleted
   * (may be 0 if the underlying store doesn't surface a count).
   * Probe-safe — swallows errors and returns 0.
   */
  async deleteByFilter(filter: SearchFilter): Promise<number> {
    try {
      return await getMemoryStore().deleteByFilter(filter);
    } catch {
      return 0;
    }
  }

  /**
   * Fetch a single memory by point ID. Returns null when the point is missing.
   * Used by the 3D-context detail panel to lazy-load the full body of a memory
   * chunk after the user clicks its node (graph payload no longer inlines it).
   */
  async getById(id: string): Promise<MemoryEntry | null> {
    const records = await getMemoryStore().retrieveByIds([id]);
    if (records.length === 0) return null;
    const r = records[0];
    return {
      id: r.id,
      content: r.text,
      metadata: r.metadata as unknown as MemoryEntry["metadata"],
    };
  }

  /**
   * Retrieve specific points by their IDs. Used for reassembling document chunks.
   */
  async retrieveByIds(ids: string[]): Promise<Array<{ content: string; chunkIndex: number }>> {
    const records = await getMemoryStore().retrieveByIds(ids);
    return records.map((r) => ({
      content: r.text,
      chunkIndex:
        typeof (r.metadata as { chunkIndex?: unknown }).chunkIndex === "number"
          ? (r.metadata as { chunkIndex: number }).chunkIndex
          : 0,
    }));
  }

  /**
   * Return collection-level stats in the legacy shape that routes/system.ts
   * and routes/knowledge.ts expect.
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
      const stats = await getMemoryStore().getCollectionStats();
      if (!stats) return null;
      let host = "";
      try { host = getVectorStore().url; } catch { /* lifecycle not initialised in some test paths */ }
      return {
        collectionName: stats.name,
        host,
        pointCount: stats.pointCount,
        segmentCount: stats.segmentCount ?? 0,
        vectorSize: stats.vectorDimensions,
        distance: "Cosine",
        diskUsageBytes: stats.diskUsageBytes ?? 0,
      };
    } catch {
      return null;
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      return await getMemoryStore().isAvailable();
    } catch {
      return false;
    }
  }
}

// ── Legacy class export (type backward-compat, no longer constructable) ───────

/**
 * @deprecated MemoryService is no longer directly constructable.
 * Use the `memoryService` singleton or lifecycle.getMemoryStore() in tests.
 */
export class MemoryService {
  constructor() {
    throw new Error(
      "MemoryService is no longer directly constructable — use the `memoryService` singleton or lifecycle.getMemoryStore() in tests",
    );
  }
}

export const memoryService = new MemoryServiceShim();
