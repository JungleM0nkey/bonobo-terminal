/**
 * Author avatar resolution. Authors change extremely rarely, so the TTL is
 * long (6h) and the negative result (unknown) is cached just as aggressively
 * to avoid hammering HF on obscure authors.
 *
 * Owns its own `avatarCache` Map with its OWN max-size (independent of the
 * search cache). Pre-refactor the cache used the search cache's 50-entry
 * limit by accident — at scale that silently evicted hot avatar rows. The
 * new cap (300) gives a comfortable working set for the ~few-dozen unique
 * GGUF publishers that surface across a typical Models tab session.
 */

import {
  HF_API,
  cacheSet,
  hfFetch,
  type CacheEntry,
} from "./client.js";

const AVATAR_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** Independent ceiling for the avatar cache. Sized for hundreds of
 *  authors without eating noticeable memory (each entry is ~150 bytes
 *  of payload; a few KB of overhead per entry through Map). */
const AVATAR_CACHE_MAX = 300;

const avatarCache = new Map<string, CacheEntry>();

/** Restricts author identifiers to HF's actual character set (alphanumerics,
 *  hyphen, underscore, period) — prevents URL injection and accidental path
 *  traversal via `/api/organizations/{author}/overview`. */
function validateAuthor(author: string): string {
  if (!author || author.length > 100 || !/^[a-zA-Z0-9][a-zA-Z0-9_\-.]{0,99}$/.test(author)) {
    throw new Error(`invalid author: ${JSON.stringify(author)}`);
  }
  return author;
}

/** Normalize HF's `avatarUrl` field. Users often get a relative
 *  `/avatars/<hash>.svg` (the generated-from-initials fallback); orgs and
 *  users with uploaded avatars get an absolute CDN URL. Return absolute so
 *  the frontend can drop it straight into `<img src>`. */
function normalizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
  if (raw.startsWith("/")) return `${HF_API}${raw}`;
  return null;
}

export interface AuthorAvatarResult {
  avatarUrl: string | null;
  type: "org" | "user" | "unknown";
  fullname?: string | null;
}

/** Look up the avatar URL for an author. Tries the organization endpoint
 *  first (more common for GGUF publishers), falls back to user, caches
 *  either outcome for 6h. Never throws for 404s — returns `{avatarUrl:null,
 *  type:"unknown"}` so the caller can render a fallback. */
export async function getAuthorAvatar(author: string): Promise<AuthorAvatarResult> {
  const key = validateAuthor(author);
  const cached = avatarCache.get(key);
  if (cached && cached.expiry > Date.now()) {
    return cached.data as AuthorAvatarResult;
  }
  const tryEndpoint = async (
    kind: "organizations" | "users",
  ): Promise<AuthorAvatarResult | null> => {
    const res = await hfFetch(`${HF_API}/api/${kind}/${encodeURIComponent(key)}/overview`);
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const body = (await res.json()) as { avatarUrl?: unknown; fullname?: unknown };
    return {
      avatarUrl: normalizeAvatarUrl(body.avatarUrl),
      type: kind === "organizations" ? "org" : "user",
      fullname: typeof body.fullname === "string" ? body.fullname : null,
    };
  };
  let result: AuthorAvatarResult;
  try {
    result = (await tryEndpoint("organizations"))
      ?? (await tryEndpoint("users"))
      ?? { avatarUrl: null, type: "unknown" };
  } catch {
    result = { avatarUrl: null, type: "unknown" };
  }
  cacheSet(avatarCache, key, result, AVATAR_CACHE_TTL_MS, AVATAR_CACHE_MAX);
  return result;
}
