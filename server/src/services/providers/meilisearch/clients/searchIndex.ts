import type { SearchIndexClient } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 10_000;

interface SearchResponse {
  hits?: Array<Record<string, unknown> & {
    _rankingScore?: number;
    _formatted?: Record<string, unknown>;
  }>;
  processingTimeMs?: number;
}

/**
 * SearchIndexClient backed by Meilisearch's REST API.
 *
 * Meilisearch is async-by-default: index creation, document upserts, and
 * batched deletes return 202 + `{ taskUid }`. For Phase B+1 v1 we don't
 * poll task completion — callers see methods resolve as soon as the task
 * is enqueued. A future iteration may surface a `getTask` helper if strict
 * read-after-write ordering becomes a requirement.
 *
 * `ensureIndex` swallows 409 (index already exists) since the call is
 * defined as idempotent in the contract; other non-2xx statuses propagate.
 *
 * `search` normalises Meilisearch's hit shape to the contract's
 * `{ id, score, document, highlights }`. Meilisearch only emits
 * `_rankingScore` when the caller passes `showRankingScore: true`; when
 * absent, we synthesise a stable positional approximation
 * (`1 - idx * 0.01`) so consumers always have a usable score.
 *
 * Document ids in Meilisearch may be string OR integer; we coerce to
 * string on read so the public surface is uniform.
 */
export function meilisearchSearchIndexClient(handle: ServiceHandle): SearchIndexClient {
  return {
    async ensureIndex(name: string, primaryKey?: string): Promise<void> {
      const body: Record<string, unknown> = { uid: name };
      if (primaryKey) body.primaryKey = primaryKey;
      try {
        await providerFetch(
          handle,
          "/indexes",
          { method: "POST", body: JSON.stringify(body) },
          { timeoutMs: REQUEST_TIMEOUT_MS },
        );
      } catch (err) {
        // 409 — index already exists; idempotent contract says swallow.
        if (err instanceof ProviderRequestError && err.status === 409) return;
        throw err;
      }
    },

    async upsertDocuments(index, documents): Promise<void> {
      await providerFetch(
        handle,
        `/indexes/${encodeURIComponent(index)}/documents`,
        { method: "POST", body: JSON.stringify(documents) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
    },

    async search(index, query, options) {
      const body: Record<string, unknown> = { q: query };
      if (options?.limit !== undefined) body.limit = options.limit;
      if (options?.attributesToHighlight) {
        body.attributesToHighlight = options.attributesToHighlight;
      }
      const data = await providerFetch<SearchResponse>(
        handle,
        `/indexes/${encodeURIComponent(index)}/search`,
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      const hits = data.hits ?? [];
      return hits.map((hit, idx) => {
        const { _rankingScore, _formatted, id, ...rest } = hit;
        const score =
          typeof _rankingScore === "number"
            ? _rankingScore
            : Math.max(0, 1 - idx * 0.01);
        const document: Record<string, unknown> = { ...rest };
        // Preserve the original id field shape inside `document` so callers
        // who reach into the document still see it.
        if (id !== undefined) document.id = id;
        const out: {
          id: string;
          score: number;
          document: Record<string, unknown>;
          highlights?: Record<string, string>;
        } = {
          id: id !== undefined ? String(id) : String(idx),
          score,
          document,
        };
        if (_formatted && typeof _formatted === "object") {
          const highlights: Record<string, string> = {};
          for (const [k, v] of Object.entries(_formatted)) {
            if (typeof v === "string") highlights[k] = v;
          }
          if (Object.keys(highlights).length > 0) out.highlights = highlights;
        }
        return out;
      });
    },

    async delete(index, ids): Promise<void> {
      await providerFetch(
        handle,
        `/indexes/${encodeURIComponent(index)}/documents/delete-batch`,
        { method: "POST", body: JSON.stringify(ids) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
    },
  };
}
