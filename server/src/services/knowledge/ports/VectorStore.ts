// server/src/services/knowledge/ports/VectorStore.ts
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchFilter,
  SearchHit,
} from "./types.js";

export interface VectorStore {
  /** Resolved base URL of the upstream vector store. */
  readonly url: string;

  upsert(record: MemoryRecord, vector: number[]): Promise<void>;

  upsertBatch(items: Array<{ record: MemoryRecord; vector: number[] }>): Promise<string[]>;

  search<M extends MemoryMetadata = MemoryMetadata>(
    vector: number[],
    options: { limit: number; filter?: SearchFilter },
  ): Promise<SearchHit<M>[]>;

  getByIds<M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]>;

  scroll<M extends MemoryMetadata = MemoryMetadata>(options: ScrollOptions): Promise<MemoryRecord<M>[]>;

  deleteByIds(ids: string[]): Promise<void>;

  deleteByFilter(filter: SearchFilter): Promise<number>;

  stats(): Promise<CollectionStats | null>;

  isAvailable(): Promise<boolean>;
}
