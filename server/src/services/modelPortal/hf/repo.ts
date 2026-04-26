/**
 * Repo-level HF Hub operations: per-repo info, tree listing, and HEAD-based
 * file resolution (commit sha + sha256 + size + signed URL).
 *
 * All three are pagination/header-aware where needed; the tree endpoint
 * walks RFC 5988 `Link: rel="next"` until exhausted.
 */

import { HFRepoInfoSchema, HFTreeRowSchema } from "@bonobo/shared-schemas";
import type { HFSearchResult } from "../../../types/modelPortal.js";
import { encodeRepoId, sanitizeRfilename, validateRev } from "../filenames.js";
import { HF_API, hfFetch, parseIngressOrThrow, HFAuthError } from "./client.js";

export interface RepoInfo extends HFSearchResult {
  sha: string; // current repo commit sha
  description?: string;
}

// Many model cards don't populate cardData.description — undefined is common.
function extractCardDescription(cardData: unknown): string | undefined {
  if (!cardData || typeof cardData !== "object") return undefined;
  const d = (cardData as Record<string, unknown>).description;
  if (typeof d !== "string") return undefined;
  const trimmed = d.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length > 400 ? trimmed.slice(0, 400).trimEnd() + "…" : trimmed;
}

export async function getRepoInfo(repoId: string): Promise<RepoInfo> {
  // HF's API requires repeated `expand=` query params, not comma-separated.
  // See the analogous pattern in `searchModels`.
  const params = new URLSearchParams();
  for (const field of [
    "siblings",
    "gated",
    "tags",
    "lastModified",
    "downloads",
    "likes",
    "sha",
    "cardData",
  ]) {
    params.append("expand", field);
  }
  const res = await hfFetch(`${HF_API}/api/models/${encodeRepoId(repoId)}?${params}`);
  if (!res.ok) throw new Error(`HF repo-info failed: ${res.status}`);
  const r = parseIngressOrThrow(
    HFRepoInfoSchema,
    await res.json(),
    `/api/models/repo/${repoId}`,
  );
  // cardData passes through the ingress schema (`.passthrough()`). Not part of
  // the declared shape so read it off the raw record.
  const description = extractCardDescription(
    (r as Record<string, unknown>).cardData,
  );
  return {
    id: String(r.id ?? repoId),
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
    sha: String(r.sha ?? ""),
    description,
  };
}

export interface TreeEntry {
  /**
   * HuggingFace's upstream `/api/models/:id/tree/:rev` endpoint uses `path`
   * in its response body, but the rest of our portal (and the frontend) uses
   * `rfilename` for file entries — that's the field name HF uses in
   * `siblings[]` via `repo-info`. We normalize to `rfilename` on ingest so
   * every consumer in the app speaks the same vocabulary. See
   * `src/services/modelPortalApi.ts`'s `RepoTreeFile` for the matching
   * frontend contract.
   */
  rfilename: string;
  size: number;
  oid: string;
  /**
   * LFS metadata. HF's upstream uses `{oid, size, pointerSize}` where `oid`
   * carries the raw sha256 hex digest of the blob. We rename that to `sha256`
   * here so the rest of the portal (and update-checker at `checkForUpdates`)
   * can read it as a sha256 directly — avoiding a long-standing latent bug
   * where HF's actual field name (`lfs.oid`) never matched the internal
   * declared field name (`lfs.sha256`), silently returning `undefined` to the
   * update checker.
   */
  lfs?: { sha256: string; size: number; pointerSize?: number };
}

/** Extract the `rel="next"` URL from an RFC 5988 Link header, if present. */
function parseLinkNext(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const m = part.match(/^\s*<([^>]+)>\s*;\s*rel="?next"?/);
    if (m) return m[1];
  }
  return null;
}

export async function getRepoTree(repoId: string, rev = "main"): Promise<TreeEntry[]> {
  const out: TreeEntry[] = [];
  const safeRev = validateRev(rev);
  const base = `${HF_API}/api/models/${encodeRepoId(repoId)}/tree/${safeRev}`;
  // HF's tree endpoint rejects `limit=1000` with 400 — the allowed range tops
  // out around 50. The `Link` header-driven pagination below handles any repo
  // bigger than a single page without further tuning here.
  let nextUrl: string | null = `${base}?expand=true&recursive=true&limit=50`;
  const guardMaxPages = 20; // hard ceiling — no GGUF repo needs > 20k files
  let pageCount = 0;
  const endpoint = `/api/models/repo/${repoId}/tree`;
  while (nextUrl && pageCount < guardMaxPages) {
    const res = await hfFetch(nextUrl);
    if (!res.ok) throw new Error(`HF tree failed: ${res.status}`);
    const raw = (await res.json()) as unknown[];
    // Validate each row via the shared ingress schema. Iterate so a single
    // malformed row surfaces with its index in the error path.
    for (let i = 0; i < raw.length; i++) {
      const row = parseIngressOrThrow(
        HFTreeRowSchema,
        raw[i],
        `${endpoint}[${i}]`,
      );
      const lfs = row.lfs
        ? {
            // HF's tree endpoint puts the sha256 hex in `lfs.oid` (no prefix),
            // NOT `lfs.sha256`. Rename on ingest so downstream consumers can
            // read `entry.lfs.sha256` as the actual sha256 digest.
            sha256: row.lfs.oid,
            size: row.lfs.size,
            ...(row.lfs.pointerSize !== undefined ? { pointerSize: row.lfs.pointerSize } : {}),
          }
        : undefined;
      out.push({
        rfilename: row.path,
        size: row.size,
        oid: row.oid,
        ...(lfs ? { lfs } : {}),
      });
    }
    nextUrl = parseLinkNext(res.headers.get("Link"));
    pageCount++;
  }
  return out;
}

export interface ResolvedFile {
  commitSha: string;
  blobSha256: string;
  sizeBytes: number;
  downloadUrl: string;
}

/** HEAD the resolve endpoint and extract commit sha + sha256 + size. */
export async function resolveFile(
  repoId: string,
  filename: string,
  rev = "main",
): Promise<ResolvedFile> {
  sanitizeRfilename(filename);
  const safeRev = validateRev(rev);
  const url = `${HF_API}/${encodeRepoId(repoId)}/resolve/${safeRev}/${encodeURIComponent(filename)}`;
  const res = await hfFetch(url, { method: "HEAD", redirect: "manual" });
  if (res.status !== 200 && res.status !== 302) {
    throw new Error(`HF resolve HEAD failed: ${res.status}`);
  }
  const commitSha = res.headers.get("X-Repo-Commit") ?? "";
  const sizeBytes = Number(
    res.headers.get("X-Linked-Size") ?? res.headers.get("Content-Length") ?? 0,
  );
  const linkedEtag = res.headers.get("X-Linked-Etag") ?? res.headers.get("ETag") ?? "";
  const blobSha256 = linkedEtag.replace(/^"|"$/g, "");
  const downloadUrl = res.status === 302 ? (res.headers.get("Location") ?? url) : url;
  if (!commitSha || !blobSha256 || !sizeBytes) {
    throw new Error("HF resolve HEAD missing X-Repo-Commit/X-Linked-Etag/X-Linked-Size");
  }
  return { commitSha, blobSha256, sizeBytes, downloadUrl };
}

// Re-export HFAuthError so tests/routes can import it from the same place
// they import resolveFile (resolveFile is the function whose 401/403/429
// translates into HFAuthError via hfFetch).
export { HFAuthError };
