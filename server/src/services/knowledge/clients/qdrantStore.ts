/**
 * QdrantStore — VectorStore implementation backed by @qdrant/js-client-rest.
 *
 * Transport-only: all methods accept pre-computed vectors.
 * NO embedding logic lives here — that belongs to the MemoryStore layer (Phase E).
 *
 * Contract:
 *  - stats() returns null on any failure (read-only, must degrade gracefully).
 *  - isAvailable() returns false on any failure.
 *  - deleteByIds() silently swallows "not found" errors; other transport errors throw.
 *  - All other methods throw on transport failure.
 */

import { QdrantClient } from "@qdrant/js-client-rest";
import { resolveCapabilityBaseUrl } from "../../capabilities/resolveUrl.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import type { VectorStore } from "../ports/VectorStore.js";
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchFilter,
  SearchHit,
} from "../ports/types.js";

const log = createLogger("knowledge:qdrant");

// ── Defaults ──────────────────────────────────────────────────────────────────

function defaultUrl(): string {
  // Precedence: explicit env var → bound vector-store capability → empty (consumer degrades).
  return process.env.QDRANT_URL ?? resolveCapabilityBaseUrl("vector-store") ?? "";
}
const DEFAULT_COLLECTION = process.env.QDRANT_COLLECTION ?? "memories";
const DEFAULT_VECTOR_SIZE = 1024; // pplx-embed-v1-0.6b output dimensions
const DEFAULT_TIMEOUT_MS = 5000;

const PAGE_SIZE = 500;
const MAX_POINTS = 5000;

// ── Filter translation ────────────────────────────────────────────────────────

/**
 * Translate a SearchFilter into a Qdrant filter object.
 * Exported for testing. Returns undefined when filter is empty/undefined.
 */
export function buildQdrantFilter(
  filter: SearchFilter | undefined,
): Record<string, unknown> | undefined {
  if (!filter) return undefined;

  const must: Array<Record<string, unknown>> = [];

  if (filter.types && filter.types.length > 0) {
    must.push({ key: "type", match: { any: filter.types } });
  }
  if (filter.tags && filter.tags.length > 0) {
    must.push({ key: "tags", match: { any: filter.tags } });
  }
  if (filter.conversationId) {
    must.push({ key: "conversationId", match: { value: filter.conversationId } });
  }
  if (filter.documentId) {
    must.push({ key: "documentId", match: { value: filter.documentId } });
  }

  return must.length > 0 ? { must } : undefined;
}

// ── Config ────────────────────────────────────────────────────────────────────

/**
 * Thrown by `ensureCollection()` when the existing Qdrant collection's
 * vector size differs from the configured `vectorSize` AND the collection
 * is non-empty. Empty mismatching collections are silently recreated.
 *
 * Routes catch this and surface as 409 with a structured payload so the
 * UI can show a "re-embed required" banner.
 */
export class DimensionMismatchError extends Error {
  readonly collection: string;
  readonly existingVectorSize: number;
  readonly expectedVectorSize: number;
  readonly pointCount: number;
  constructor(args: {
    collection: string;
    existingVectorSize: number;
    expectedVectorSize: number;
    pointCount: number;
  }) {
    super(
      `QdrantStore: collection "${args.collection}" has vector size ${args.existingVectorSize} ` +
        `but configured embedding produces ${args.expectedVectorSize}-dim vectors ` +
        `(${args.pointCount} points exist — re-embed required)`,
    );
    this.name = "DimensionMismatchError";
    this.collection = args.collection;
    this.existingVectorSize = args.existingVectorSize;
    this.expectedVectorSize = args.expectedVectorSize;
    this.pointCount = args.pointCount;
  }
}

export interface QdrantStoreConfig {
  /** Qdrant base URL. Defaults to env QDRANT_URL, then the bound `vector-store` capability. */
  url?: string;
  /** Collection name. Defaults to env QDRANT_COLLECTION or "memories". */
  collectionName?: string;
  /** Vector dimensions. Defaults to 1024 (pplx-embed-v1-0.6b). */
  vectorSize?: number;
  /** Per-request timeout in ms. Defaults to 5000. */
  timeoutMs?: number;
}

// ── QdrantStore ───────────────────────────────────────────────────────────────

/**
 * VectorStore implementation backed by Qdrant.
 *
 * Accepts an optional second constructor parameter for test injection — avoids
 * module-level mocking while keeping the public API clean.
 */
export class QdrantStore implements VectorStore {
  public readonly client: QdrantClient;
  readonly collectionName: string;
  private readonly vectorSize: number;
  private readonly timeoutMs: number;

  // Exposed for tests (snapshot of resolved URL).
  readonly url: string;

  constructor(config: QdrantStoreConfig = {}, client?: QdrantClient) {
    this.url = config.url ?? defaultUrl();
    this.collectionName = config.collectionName ?? DEFAULT_COLLECTION;
    this.vectorSize = config.vectorSize ?? DEFAULT_VECTOR_SIZE;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    this.client =
      client ??
      new QdrantClient({ url: this.url, timeout: this.timeoutMs });
  }

  // ── Collection lifecycle ──────────────────────────────────────────────────

  /**
   * Ensure the collection exists and payload indexes are created.
   *
   * Called explicitly from the lifecycle layer (Phase E) — NOT lazily from
   * read/write methods. Throws on transport failure.
   *
   * Indexes created:
   *  - `type`  (new — Phase G needs this for typed memory queries)
   *  - `tags`  (legacy — used by listMemoriesOnly until Plan 3 retires it)
   */
  async ensureCollection(): Promise<void> {
    const collections = await this.client.getCollections();
    const exists = collections.collections.some(
      (c) => c.name === this.collectionName,
    );

    if (!exists) {
      await this.client.createCollection(this.collectionName, {
        vectors: { size: this.vectorSize, distance: "Cosine" },
      });
      log.info(
        `Created Qdrant collection "${this.collectionName}" (${this.vectorSize}-dim Cosine)`,
      );
    } else {
      // Existing collection — verify vector size matches our embedding dim.
      const info = await this.client.getCollection(this.collectionName);
      const vectors = info.config?.params?.vectors;
      let existingSize: number | null = null;
      if (vectors && typeof vectors === "object" && "size" in vectors) {
        const sz = (vectors as Record<string, unknown>).size;
        if (typeof sz === "number") existingSize = sz;
      }
      const pointCount = info.points_count ?? 0;

      if (existingSize !== null && existingSize !== this.vectorSize) {
        if (pointCount === 0) {
          log.warn(
            `Qdrant collection "${this.collectionName}" has vector size ${existingSize} but ` +
              `embedding produces ${this.vectorSize}-dim vectors; collection is empty — recreating.`,
          );
          await this.client.deleteCollection(this.collectionName);
          await this.client.createCollection(this.collectionName, {
            vectors: { size: this.vectorSize, distance: "Cosine" },
          });
        } else {
          throw new DimensionMismatchError({
            collection: this.collectionName,
            existingVectorSize: existingSize,
            expectedVectorSize: this.vectorSize,
            pointCount,
          });
        }
      }
    }
    // Idempotently ensure indexes — allSettled so "already exists" errors don't bubble.
    await this.ensurePayloadIndexes();
  }

  /** @private */
  private async ensurePayloadIndexes(): Promise<void> {
    const results = await Promise.allSettled([
      this.client.createPayloadIndex(this.collectionName, {
        field_name: "type",
        field_schema: "keyword",
      }),
      this.client.createPayloadIndex(this.collectionName, {
        field_name: "tags",
        field_schema: "keyword",
      }),
    ]);
    for (const r of results) {
      if (r.status === "rejected") {
        const msg = getErrorMessage(r.reason);
        if (!/already exists|already created/i.test(msg)) {
          log.warn(`createPayloadIndex unexpected failure: ${msg}`);
        }
      }
    }
  }

  // ── VectorStore.upsert ────────────────────────────────────────────────────

  async upsert(record: MemoryRecord, vector: number[]): Promise<void> {
    const { id, text, timestamp, metadata } = record;
    try {
      await this.client.upsert(this.collectionName, {
        wait: true,
        points: [
          {
            id,
            vector,
            payload: {
              text,
              timestamp,
              ...metadata,
            },
          },
        ],
      });
    } catch (err) {
      throw new Error(`QdrantStore.upsert(collection=${this.collectionName}, id=${id}): ${getErrorMessage(err)}`);
    }
  }

  // ── VectorStore.upsertBatch ───────────────────────────────────────────────

  async upsertBatch(
    items: Array<{ record: MemoryRecord; vector: number[] }>,
  ): Promise<string[]> {
    if (items.length === 0) return [];

    try {
      await this.client.upsert(this.collectionName, {
        wait: true,
        points: items.map(({ record, vector }) => ({
          id: record.id,
          vector,
          payload: {
            text: record.text,
            timestamp: record.timestamp,
            ...record.metadata,
          },
        })),
      });
    } catch (err) {
      throw new Error(`QdrantStore.upsertBatch(collection=${this.collectionName}, count=${items.length}): ${getErrorMessage(err)}`);
    }

    return items.map(({ record }) => record.id);
  }

  // ── VectorStore.search ────────────────────────────────────────────────────

  async search<M extends MemoryMetadata = MemoryMetadata>(
    vector: number[],
    options: { limit: number; filter?: SearchFilter },
  ): Promise<SearchHit<M>[]> {
    const qdrantFilter = buildQdrantFilter(options.filter);

    let results: Awaited<ReturnType<QdrantClient["search"]>>;
    try {
      results = await this.client.search(this.collectionName, {
        vector,
        limit: options.limit,
        with_payload: true,
        ...(qdrantFilter ? { filter: qdrantFilter } : {}),
      });
    } catch (err) {
      throw new Error(`QdrantStore.search(collection=${this.collectionName}): ${getErrorMessage(err)}`);
    }

    return results.map((r) => {
      const payload = (r.payload ?? {}) as Record<string, unknown>;
      const { text, timestamp, ...rest } = payload;
      return {
        id: String(r.id),
        text: String(text ?? ""),
        score: r.score,
        timestamp: typeof timestamp === "number" ? timestamp : 0,
        metadata: rest as unknown as M,
      };
    });
  }

  // ── VectorStore.getByIds ──────────────────────────────────────────────────

  async getByIds<M extends MemoryMetadata = MemoryMetadata>(
    ids: string[],
  ): Promise<MemoryRecord<M>[]> {
    if (ids.length === 0) return [];

    let points: Awaited<ReturnType<QdrantClient["retrieve"]>>;
    try {
      points = await this.client.retrieve(this.collectionName, {
        ids,
        with_payload: true,
      });
    } catch (err) {
      throw new Error(`QdrantStore.getByIds(collection=${this.collectionName}, count=${ids.length}): ${getErrorMessage(err)}`);
    }

    return points.map((p) => {
      const payload = (p.payload ?? {}) as Record<string, unknown>;
      const { text, timestamp, ...rest } = payload;
      return {
        id: String(p.id),
        text: String(text ?? ""),
        timestamp: typeof timestamp === "number" ? timestamp : 0,
        metadata: rest as unknown as M,
      };
    });
  }

  // ── VectorStore.scroll ────────────────────────────────────────────────────

  /**
   * Scroll points matching options.filter, paginated up to MAX_POINTS.
   *
   * When recentFirst is unset, results are returned in Qdrant's natural scroll
   * order (no client-side sort). The legacy memoryService._scrollAndSort always
   * sorted desc; callers that depended on that ordering must now pass
   * recentFirst: true explicitly.
   */
  async scroll<M extends MemoryMetadata = MemoryMetadata>(
    options: ScrollOptions,
  ): Promise<MemoryRecord<M>[]> {
    const { limit, filter, recentFirst } = options;
    const qdrantFilter = buildQdrantFilter(filter);

    type PointRecord = { id: string | number; payload: Record<string, unknown> };
    const allPoints: PointRecord[] = [];
    let nextOffset: string | number | null | undefined = undefined;

    do {
      let result: Awaited<ReturnType<QdrantClient["scroll"]>>;
      try {
        result = await this.client.scroll(this.collectionName, {
          limit: PAGE_SIZE,
          with_payload: true,
          ...(qdrantFilter ? { filter: qdrantFilter } : {}),
          ...(nextOffset != null ? { offset: nextOffset } : {}),
        });
      } catch (err) {
        throw new Error(`QdrantStore.scroll(collection=${this.collectionName}): ${getErrorMessage(err)}`);
      }

      allPoints.push(...((result.points ?? []) as PointRecord[]));

      const rawOffset = result.next_page_offset;
      nextOffset =
        typeof rawOffset === "string" || typeof rawOffset === "number"
          ? rawOffset
          : null;
    } while (nextOffset != null && allPoints.length < MAX_POINTS);

    if (allPoints.length >= MAX_POINTS) {
      log.warn(
        `scroll hit safety cap (${MAX_POINTS} points) — results may be incomplete`,
      );
    }

    const records: MemoryRecord<M>[] = allPoints.map((p) => {
      const payload = (p.payload ?? {}) as Record<string, unknown>;
      const { text, timestamp, ...rest } = payload;
      return {
        id: String(p.id),
        text: String(text ?? ""),
        timestamp: typeof timestamp === "number" ? timestamp : 0,
        metadata: rest as unknown as M,
      };
    });

    if (recentFirst) {
      records.sort((a, b) => b.timestamp - a.timestamp);
    }

    return limit !== undefined ? records.slice(0, limit) : records;
  }

  // ── VectorStore.deleteByIds ───────────────────────────────────────────────

  async deleteByIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;

    try {
      await this.client.delete(this.collectionName, {
        wait: true,
        points: ids,
      });
    } catch (err) {
      const msg = getErrorMessage(err);
      if (msg.toLowerCase().includes("not found")) return;
      throw new Error(`QdrantStore.deleteByIds(collection=${this.collectionName}, count=${ids.length}): ${msg}`);
    }
  }

  // ── VectorStore.deleteByFilter ────────────────────────────────────────────

  async deleteByFilter(filter: SearchFilter): Promise<number> {
    const qdrantFilter = buildQdrantFilter(filter);
    if (!qdrantFilter) {
      throw new Error("QdrantStore.deleteByFilter: filter must not be empty");
    }

    try {
      await this.client.delete(this.collectionName, {
        wait: true,
        filter: qdrantFilter,
      });
    } catch (err) {
      const mustCount = Array.isArray((qdrantFilter as Record<string, unknown>).must)
        ? ((qdrantFilter as Record<string, unknown>).must as unknown[]).length
        : 0;
      throw new Error(`QdrantStore.deleteByFilter(collection=${this.collectionName}, mustClauses=${mustCount}): ${getErrorMessage(err)}`);
    }

    // Qdrant SDK does not surface deleted count from delete-by-filter; callers should not rely on the return value.
    return 0;
  }

  // ── VectorStore.stats ─────────────────────────────────────────────────────

  /**
   * Returns collection stats or null on any failure (read-only, degrade gracefully).
   */
  async stats(): Promise<CollectionStats | null> {
    try {
      const info = await this.client.getCollection(this.collectionName);
      const vectors = info.config?.params?.vectors;
      // The vectors config may be a VectorParams object (single unnamed vector)
      // or a map. We treat it as a single-vector collection (which it always is
      // for this codebase).
      let vectorDimensions = this.vectorSize;
      if (vectors && typeof vectors === "object" && "size" in vectors) {
        vectorDimensions =
          typeof (vectors as Record<string, unknown>).size === "number"
            ? ((vectors as Record<string, unknown>).size as number)
            : this.vectorSize;
      }

      const rawInfo = info as Record<string, unknown>;
      const diskBytes =
        typeof rawInfo.disk_data_size === "number" ? rawInfo.disk_data_size : undefined;

      return {
        name: this.collectionName,
        pointCount: info.points_count ?? 0,
        vectorDimensions,
        segmentCount: info.segments_count ?? undefined,
        diskUsageBytes: diskBytes,
      };
    } catch (err) {
      log.warn(`QdrantStore.stats() failed (returning null): ${getErrorMessage(err)}`);
      return null;
    }
  }

  // ── VectorStore.isAvailable ───────────────────────────────────────────────

  async isAvailable(): Promise<boolean> {
    try {
      await this.client.getCollections();
      return true;
    } catch {
      return false;
    }
  }
}
