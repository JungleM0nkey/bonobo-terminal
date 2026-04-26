/**
 * Hugging Face Hub HTTP transport substrate.
 *
 * Owns the low-level fetch wrapper, auth-header construction, status-code
 * → HFAuthError mapping, the shared Zod ingress validator, and the small
 * cache utilities consumed by both the search cache and the avatar cache.
 *
 * Higher-level operations (search, repo info/tree, avatar, token) compose
 * on top of `hfFetch` and `parseIngressOrThrow`.
 */

import type { ZodIssue, ZodTypeAny, z } from "zod";

import { createLogger } from "../../../utils/logger.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";
import type { TokenHint } from "../../../types/modelPortal.js";

export const HF_API = "https://huggingface.co";
export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
export const SEARCH_CACHE_MAX = 50;

const log = createLogger("modelPortal");

export type CacheEntry = { data: unknown; expiry: number };

/** Drop expired entries in place. Called from `cacheSet` before the size
 *  trim to avoid evicting still-fresh entries when an expired one is
 *  available to remove. */
export function pruneExpired<T>(cache: Map<string, { data: T; expiry: number }>): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (entry.expiry <= now) cache.delete(key);
  }
}

/** LRU-with-TTL insert for a Map-backed cache. Re-insert moves the key to
 *  the end of insertion order so an `oldest = keys().next().value` call
 *  evicts the least-recently-used entry. The `maxSize` parameter lets each
 *  cache pick its own ceiling — the search cache stays small (50 entries
 *  with 5-min TTL) while the avatar cache can hold more (300 entries with
 *  6-hour TTL) without one stomping the other. */
export function cacheSet<T>(
  cache: Map<string, { data: T; expiry: number }>,
  key: string,
  data: T,
  ttlMs: number,
  maxSize: number = SEARCH_CACHE_MAX,
): void {
  cache.delete(key);
  cache.set(key, { data, expiry: Date.now() + ttlMs });
  if (cache.size > maxSize) {
    pruneExpired(cache);
    while (cache.size > maxSize) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
}

/** Read the current HF access token. Exported so routes can use the same
 *  resolution order as the HF API client (env var for now; will consult the
 *  persistent apiKeyStore once that integration lands for HF_TOKEN). */
export function getHfToken(): string | undefined {
  const t = process.env.HF_TOKEN?.trim();
  return t ? t : undefined;
}

/** Build fetch headers with optional HF_TOKEN. */
export function hfHeaders(): Record<string, string> {
  const token = getHfToken();
  return {
    "User-Agent": "bonobo-terminal/1.0 (+https://github.com/bonobo)",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Error thrown when an HF call hits auth / rate-limit boundaries.
 *  Carries a `tokenHint` so routes can set the X-Portal-Needs-Token header. */
export class HFAuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly tokenHint: TokenHint,
    message: string,
  ) {
    super(message);
    this.name = "HFAuthError";
  }
}

/** Single entry point for HF Hub HTTP calls. Applies proxy config, merges
 *  auth headers, and translates 401/403/429 into `HFAuthError` so callers
 *  don't have to repeat status-code switch logic. */
export async function hfFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const proxy = getProxyForUrl(url, "llm");
  const res = await fetch(url, {
    ...init,
    headers: { ...hfHeaders(), ...(init.headers ?? {}) },
    ...(proxy ? { proxy } : {}),
  } as RequestInit);
  if (res.status === 429) {
    throw new HFAuthError(429, "ratelimit", "HF rate limit exceeded");
  }
  if (res.status === 401) {
    throw new HFAuthError(401, "needs-token", "HF authentication required — provide an access token");
  }
  if (res.status === 403) {
    throw new HFAuthError(403, "gated", "HF access forbidden — license may need acceptance on the model's HF page");
  }
  return res;
}

/**
 * Parse an HF upstream response body through a shared ingress schema. On
 * failure, emit a structured `schema-drift` warning AND throw so callers can
 * fail fast rather than silently shipping a malformed payload to consumers.
 *
 * `endpoint` is the logical /api/models/* path the current operation is
 * servicing — it's what surfaces in the thrown Error and the log line, so
 * downstream diagnostics can pinpoint the drift without inspecting internals.
 */
export function parseIngressOrThrow<S extends ZodTypeAny>(
  schema: S,
  data: unknown,
  endpoint: string,
): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issues: ZodIssue[] = result.error.issues;
  log.warn(
    JSON.stringify({
      event: "schema-drift",
      endpoint,
      direction: "ingress",
      issues: issues.slice(0, 3),
    }),
  );
  const first = issues[0];
  const path = first?.path?.join(".") || "<root>";
  const msg = first?.message || "unknown";
  throw new Error(`HF response shape drift at ${endpoint}: ${path} - ${msg}`);
}
