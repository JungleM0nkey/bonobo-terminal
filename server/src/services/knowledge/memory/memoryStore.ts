/**
 * MemoryStore — the embed-then-store wrapper that the rest of the codebase
 * actually wants. Composes EmbeddingProvider + VectorStore.
 *
 * Constructed by lifecycle.initKnowledge() with concrete clients;
 * accessed via lifecycle.getMemoryStore(). Plan 3 migrates direct callers
 * off the memoryService shim and onto getMemoryStore() directly.
 */

import type { EmbeddingProvider } from "../ports/EmbeddingProvider.js";
import type { VectorStore } from "../ports/VectorStore.js";
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  SearchFilter,
  SearchHit,
} from "../ports/types.js";

export interface MemoryStoreConfig {
  embeddings: EmbeddingProvider;
  vectorStore: VectorStore;
}

export class MemoryStore {
  constructor(private readonly cfg: MemoryStoreConfig) {}

  /**
   * Embed text and store the record. Returns the ID of the stored entry.
   *
   * Phase E does NOT enforce metadata.type — Phase G will add the throw
   * alongside the writer updates that set type explicitly. For now, accept
   * whatever metadata shape is passed.
   */
  async save(entry: {
    id?: string;
    text: string;
    metadata: MemoryMetadata;
  }): Promise<string> {
    const vector = await this.cfg.embeddings.embedQuery(entry.text);
    const id = entry.id ?? crypto.randomUUID();
    const record: MemoryRecord = {
      id,
      text: entry.text,
      metadata: entry.metadata,
      timestamp: Date.now(),
    };
    await this.cfg.vectorStore.upsert(record, vector);
    return id;
  }

  /**
   * Semantic search over stored memories.
   */
  async search<M extends MemoryMetadata = MemoryMetadata>(
    query: string,
    limit: number,
    filter?: SearchFilter,
  ): Promise<SearchHit<M>[]> {
    const vector = await this.cfg.embeddings.embedQuery(query);
    return this.cfg.vectorStore.search<M>(vector, { limit, filter });
  }

  /**
   * List memory entries of type "fact" only (excludes document chunks and archives).
   *
   * BEHAVIOR CHANGE vs old (intentional, per plan): uses positive type filter
   * instead of must_not tag exclusion. Old data has no `type` field until
   * Phase F backfill — so this returns 0 results until backfill runs. That
   * is acceptable: by the time this PR lands the user is reviewing all five
   * phases together, and Phase F will run on first server restart.
   */
  async listMemoriesOnly<M extends MemoryMetadata = MemoryMetadata>(
    limit: number,
  ): Promise<MemoryRecord<M>[]> {
    return this.cfg.vectorStore.scroll<M>({
      filter: { types: ["fact"] },
      limit,
      recentFirst: true,
    });
  }

  /**
   * List the N most recent records across all types.
   * Convenience wrapper kept for backward compat (used by memoryGraphService).
   */
  async listRecent<M extends MemoryMetadata = MemoryMetadata>(
    limit: number,
  ): Promise<MemoryRecord<M>[]> {
    return this.cfg.vectorStore.scroll<M>({ limit, recentFirst: true });
  }

  /**
   * Delete a record by ID.
   */
  async delete(id: string): Promise<void> {
    return this.cfg.vectorStore.deleteByIds([id]);
  }

  /**
   * Delete all records matching the given filter. Returns count of deleted records
   * (may be 0 if the underlying store doesn't surface a count).
   */
  async deleteByFilter(filter: SearchFilter): Promise<number> {
    return this.cfg.vectorStore.deleteByFilter(filter);
  }

  /**
   * Retrieve specific records by their IDs.
   */
  async retrieveByIds<M extends MemoryMetadata = MemoryMetadata>(
    ids: string[],
  ): Promise<MemoryRecord<M>[]> {
    return this.cfg.vectorStore.getByIds<M>(ids);
  }

  /**
   * Return collection-level statistics. Returns null on any failure.
   */
  async getCollectionStats(): Promise<CollectionStats | null> {
    return this.cfg.vectorStore.stats();
  }

  /**
   * Returns true only when BOTH the embedding provider and vector store are reachable.
   */
  async isAvailable(): Promise<boolean> {
    const [emb, vec] = await Promise.all([
      this.cfg.embeddings.isAvailable(),
      this.cfg.vectorStore.isAvailable(),
    ]);
    return emb && vec;
  }
}
