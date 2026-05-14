import type { VectorStoreClient } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 10_000;

interface CollectionInfoResponse {
  result?: {
    points_count?: number;
    vectors_count?: number;
    config?: {
      params?: {
        vectors?: {
          size?: number;
          distance?: string;
        };
      };
    };
  };
}

interface SearchResponse {
  result?: Array<{
    id: string | number;
    score: number;
    payload?: Record<string, unknown>;
  }>;
}

/**
 * VectorStoreClient backed by Qdrant's REST API.
 *
 * `ensureCollection` is idempotent: on 400/409 (collection already exists —
 * the status varies across Qdrant versions) it fetches the existing
 * collection and validates the vector size matches; mismatches throw.
 *
 * Qdrant accepts integer or string point ids; we coerce to string on read
 * so consumers see a uniform shape regardless of how the points were
 * written.
 */
export function qdrantVectorStoreClient(handle: ServiceHandle): VectorStoreClient {
  async function getCollectionInfo(name: string): Promise<CollectionInfoResponse["result"] | null> {
    try {
      const data = await providerFetch<CollectionInfoResponse>(
        handle,
        `/collections/${encodeURIComponent(name)}`,
        { method: "GET" },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      return data.result ?? null;
    } catch {
      return null;
    }
  }

  return {
    async ensureCollection(
      name: string,
      vectorSize: number,
      distance: "Cosine" | "Dot" | "Euclid" = "Cosine",
    ): Promise<void> {
      const path = `/collections/${encodeURIComponent(name)}`;
      try {
        await providerFetch(
          handle,
          path,
          {
            method: "PUT",
            body: JSON.stringify({ vectors: { size: vectorSize, distance } }),
          },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
        return;
      } catch (err) {
        if (!(err instanceof ProviderRequestError) || (err.status !== 400 && err.status !== 409)) {
          throw err;
        }
        // Already-exists path: fetch the existing collection and compare
        // vectorSize before swallowing the conflict.
        const info = await getCollectionInfo(name);
        const existingSize = info?.config?.params?.vectors?.size;
        if (typeof existingSize !== "number") {
          // Couldn't introspect — re-throw the original conflict so the
          // caller surfaces a meaningful error.
          throw err;
        }
        if (existingSize !== vectorSize) {
          throw new Error(
            `Qdrant collection "${name}" exists with vector size ${existingSize}, expected ${vectorSize}`,
          );
        }
        // Match — no-op.
      }
    },

    async upsert(collection, points): Promise<void> {
      await providerFetch(
        handle,
        `/collections/${encodeURIComponent(collection)}/points`,
        {
          method: "PUT",
          body: JSON.stringify({ points }),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
    },

    async search(collection, vector, options) {
      const body: Record<string, unknown> = {
        vector,
        limit: options.limit,
      };
      if (options.filter) body.filter = options.filter;
      const data = await providerFetch<SearchResponse>(
        handle,
        `/collections/${encodeURIComponent(collection)}/points/search`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      const rows = data.result ?? [];
      return rows.map((r) => ({
        id: String(r.id),
        score: r.score,
        payload: r.payload,
      }));
    },

    async delete(collection, ids): Promise<void> {
      await providerFetch(
        handle,
        `/collections/${encodeURIComponent(collection)}/points/delete`,
        {
          method: "POST",
          body: JSON.stringify({ points: ids }),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
    },

    async stats(collection) {
      const info = await getCollectionInfo(collection);
      if (!info) return null;
      const count = info.points_count ?? info.vectors_count;
      if (typeof count !== "number") return null;
      return { vectorsCount: count };
    },
  };
}
