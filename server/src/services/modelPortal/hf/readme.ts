/**
 * HuggingFace model-card (README.md) fetcher.
 *
 * Pulls the raw markdown from `https://huggingface.co/{repoId}/resolve/main/
 * README.md`, strips the leading YAML frontmatter (license / tags / library
 * metadata are already surfaced elsewhere in the UI), and rewrites relative
 * image paths to absolute HF resolve URLs so `<img>` tags render straight
 * from HF's CDN without extra proxying.
 *
 * Mirrors the `avatar.ts` cache pattern (module-level Map + cacheSet) — TTL
 * is 1h since model cards change less often than avatars but more often than
 * never, and the size cap is small (100) because README payloads are larger
 * than avatar URL strings.
 *
 * 404 → `null` (cached). Auth/rate-limit errors (401/403/429) propagate as
 * `HFAuthError` so the route layer can return the matching status to the
 * frontend, identical to the rest of the HF API surface.
 */

import { encodeRepoId } from "../filenames.js";
import {
  HF_API,
  cacheSet,
  hfFetch,
  type CacheEntry,
} from "./client.js";

const README_CACHE_TTL_MS = 60 * 60 * 1000; // 1h
const README_CACHE_MAX = 100;

const readmeCache = new Map<string, CacheEntry>();

/** Drop a leading YAML frontmatter block (`---\n...\n---\n`) if present.
 *  Only matches at file start; cards without frontmatter pass through. */
function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

/** True for URLs that should NOT be rewritten — already absolute / data /
 *  protocol-relative / anchor / scheme-prefixed-without-`//`.
 *
 *  Schemes without an authority (e.g. `data:`, `blob:`, `mailto:`) don't
 *  match the `://` regex, so they need their own guards. Without these,
 *  `blob:https://huggingface.co/...` would be mangled into the HF resolve
 *  URL prefix when an HF model card embeds browser-generated assets. */
function isAbsoluteUrl(url: string): boolean {
  return (
    /^[a-z][a-z0-9+\-.]*:\/\//i.test(url)
    || url.startsWith("//")
    || url.startsWith("data:")
    || url.startsWith("blob:")
    || url.startsWith("#")
    || url.startsWith("mailto:")
  );
}

/** Build the HF resolve URL for a relative path in a repo's README. HF
 *  serves images out of the same commit tree, so `resolve/main/<path>` is
 *  the canonical CDN-backed entry. Leading `./` is stripped; query strings
 *  are preserved. */
function resolveRelative(repoId: string, rawPath: string): string {
  const normalized = rawPath.replace(/^\.\//, "").replace(/^\/+/, "");
  return `${HF_API}/${encodeRepoId(repoId)}/resolve/main/${normalized}`;
}

/** Rewrite both markdown image syntax `![alt](path)` and HTML `<img src=...>`
 *  to absolute HF resolve URLs whenever the path is relative. Markdown link
 *  syntax (no `!`) is intentionally NOT rewritten — those are usually
 *  documentation links, not assets, and the original anchor behaviour is
 *  more useful (they break to HF's web view, which renders the target). */
function rewriteImages(md: string, repoId: string): string {
  // Markdown images: ![alt](url "optional title")
  const mdImg = md.replace(
    /!\[([^\]]*)\]\(\s*([^()\s]+)(\s+"[^"]*")?\s*\)/g,
    (full, alt, url, title) =>
      isAbsoluteUrl(url)
        ? full
        : `![${alt}](${resolveRelative(repoId, url)}${title ?? ""})`,
  );
  // HTML <img src="..."> — handle both quote styles. Anchored via `<img`
  // so we match only the tag's attributes block, not arbitrary "src=" text.
  return mdImg.replace(
    /<img\b([^>]*?)\bsrc\s*=\s*(['"])([^'"]+)\2/gi,
    (full, pre, quote, url) =>
      isAbsoluteUrl(url)
        ? full
        : `<img${pre}src=${quote}${resolveRelative(repoId, url)}${quote}`,
  );
}

/**
 * Fetch a repo's README.md from HF, strip frontmatter, rewrite relative
 * image URLs to absolute, and cache the result. Returns `null` when the
 * repo has no README (404 from HF). Throws `HFAuthError` for 401/403/429
 * so the route layer can pass through the auth/rate-limit signal.
 */
export async function getRepoReadme(repoId: string): Promise<string | null> {
  const cached = readmeCache.get(repoId);
  if (cached && cached.expiry > Date.now()) {
    return cached.data as string | null;
  }
  const url = `${HF_API}/${encodeRepoId(repoId)}/resolve/main/README.md`;
  const res = await hfFetch(url);
  if (res.status === 404) {
    cacheSet(readmeCache, repoId, null, README_CACHE_TTL_MS, README_CACHE_MAX);
    return null;
  }
  if (!res.ok) {
    throw new Error(`HF readme failed: ${res.status}`);
  }
  const raw = await res.text();
  const processed = rewriteImages(stripFrontmatter(raw), repoId);
  cacheSet(readmeCache, repoId, processed, README_CACHE_TTL_MS, README_CACHE_MAX);
  return processed;
}
