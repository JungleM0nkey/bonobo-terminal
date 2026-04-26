/**
 * HF model-search wrapper around `/api/models?...` with TTL-bound cache.
 *
 * Cache is local to this module (private Map) — sized at SEARCH_CACHE_MAX
 * with the 5-minute TTL defined in `client.ts`. Avatars use their own.
 */

import { HFModelListResponseSchema } from "@bonobo/shared-schemas";
import type { HFSearchResult } from "../../../types/modelPortal.js";
import {
  HF_API,
  SEARCH_CACHE_MAX,
  SEARCH_CACHE_TTL_MS,
  cacheSet,
  hfFetch,
  parseIngressOrThrow,
  type CacheEntry,
} from "./client.js";

export type SearchSort = "trendingScore" | "downloads" | "likes" | "lastModified";

export interface SearchOptions {
  q?: string;
  sort?: SearchSort;
  direction?: -1 | 1;
  limit?: number;
  cursor?: string;
}

const searchCache = new Map<string, CacheEntry>();

export async function searchModels(opts: SearchOptions): Promise<HFSearchResult[]> {
  const params = new URLSearchParams({
    filter: "gguf",
    sort: opts.sort ?? "trendingScore",
    direction: String(opts.direction ?? -1),
    limit: String(opts.limit ?? 30),
    full: "true",
  });
  // HF's API rejects `expand=a,b,c` — it requires repeated query params
  // (`expand=a&expand=b&expand=c`). Pass each field via append().
  for (const field of ["siblings", "gated", "tags", "lastModified", "downloads", "likes"]) {
    params.append("expand", field);
  }
  if (opts.q) params.set("search", opts.q);
  if (opts.cursor) params.set("cursor", opts.cursor);

  const key = params.toString();
  const cached = searchCache.get(key);
  if (cached && cached.expiry > Date.now()) {
    return cached.data as HFSearchResult[];
  }

  const res = await hfFetch(`${HF_API}/api/models?${params}`);
  if (!res.ok) {
    throw new Error(`HF search failed: ${res.status}`);
  }
  const raw = parseIngressOrThrow(
    HFModelListResponseSchema,
    await res.json(),
    "/api/models/search",
  );
  const data: HFSearchResult[] = raw.map((r) => ({
    id: String(r.id ?? ""),
    author: String(r.author ?? ""),
    downloads: Number(r.downloads ?? 0),
    likes: Number(r.likes ?? 0),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    lastModified: String(r.lastModified ?? ""),
    gated: (r.gated as HFSearchResult["gated"]) ?? false,
    siblings: Array.isArray(r.siblings)
      ? (r.siblings as { rfilename: string; size?: number }[]).filter((s) =>
          s.rfilename?.endsWith(".gguf"),
        )
      : [],
  }));
  cacheSet(searchCache, key, data, SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX);
  return data;
}
