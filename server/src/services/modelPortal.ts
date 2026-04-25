/**
 * Models portal service — HF client, download coordinator, GGUF inspector,
 * update checker. EventEmitter for SSE progress.
 *
 * This file grows through subsequent tasks; for now it contains only
 * pure helpers testable without network or disk.
 */

import { EventEmitter } from "events";
import { join, sep, basename, dirname } from "path";
import { statSync, existsSync, createReadStream } from "fs";
import { rename, unlink, copyFile, readdir, mkdir, writeFile } from "fs/promises";
import { pipeline } from "stream/promises";
import { createHash } from "crypto";
import { gguf } from "@huggingface/gguf";
import type { ZodIssue, ZodTypeAny, z } from "zod";
import {
  HFModelListResponseSchema,
  HFRepoInfoSchema,
  HFTreeRowSchema,
  HFWhoamiResponseSchema,
} from "@bonobo/shared-schemas";
import type { GGUFMetadata as OurGGUFMetadata, HFSearchResult, TokenHint, HFPreset, InstalledModel, UpdateStatus } from "../types/modelPortal.js";
import { createLogger } from "../utils/logger.js";
import { getProxyForUrl } from "../config/proxyConfig.js";
import { getModelsDir, SERVER_DATA_DIR, USER_DATA_DIR } from "../config/paths.js";
import { downloadManager } from "./downloadManager.js";
import { reloadHFPresets } from "../config/modelPresets.js";
import { loadJson, saveJson } from "../utils/jsonFileStore.js";
import {
  upsertInstalledModel,
  listInstalledModels as storeListInstalled,
  getInstalledModel as storeGet,
  deleteInstalledModel as storeDelete,
} from "./stores/modelPortalStore.js";
import { getActivePresetId, clearOverridesFor } from "../config/presetOverrides.js";
import { UPDATE_CHECK_DEBOUNCE_MS } from "../config/limits.js";
import { fireAndForget } from "../utils/fireAndForget.js";

// Re-export event emitter singleton (other modules subscribe to this).
export const modelPortalEvents = new EventEmitter();

// ──────────────────────────────────────────────────────────────────
// Filename & sibling helpers
// ──────────────────────────────────────────────────────────────────

/** Extract a GGUF quant label from a filename (case-insensitive match). */
export function quantFromFilename(filename: string): string {
  const match = filename.match(/(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d)(?=\.gguf$|[.\-_])/i);
  return match ? match[1].toUpperCase() : "unknown";
}

/** If `filename` is a split GGUF part (*-NNNNN-of-NNNNN.gguf), return all
 *  siblings that belong to the same bundle — in order. Otherwise null. */
export function detectSplitParts(filename: string, siblings: string[]): string[] | null {
  const m = filename.match(/^(.+?)-\d{5}-of-\d{5}\.gguf$/);
  if (!m) return null;
  const prefix = m[1];
  return siblings
    .filter((s) => new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{5}-of-\\d{5}\\.gguf$`).test(s))
    .sort();
}

/** Find the first sibling whose filename looks like an mmproj companion. */
export function detectMmprojSibling(siblings: string[]): string | null {
  return siblings.find((s) => /mmproj/i.test(s) && s.endsWith(".gguf")) ?? null;
}

/** Thrown when an HF-provided `rfilename` fails sanitization (path traversal,
 *  NUL bytes, unsupported subdir, etc.). Distinct from HFAuthError so callers
 *  can treat it as a hard client error rather than an auth prompt. */
export class HFFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HFFileError";
  }
}

/** Sanitize a Hugging Face `rfilename` before it's used in any filesystem or
 *  URL path operation. HF tree responses can theoretically contain anything;
 *  rejecting unsafe inputs at the boundary is the defense in depth.
 *
 *  Rejects:
 *    - empty strings
 *    - NUL bytes (`\0`) — truncates filesystem paths on POSIX
 *    - `..` segments anywhere (prevents parent-dir escape)
 *    - leading `/` (absolute paths)
 *    - backslashes (Windows-style separators, and defense-in-depth on *nix)
 *    - `/` (subdirs). HF DOES allow subdirs in repos but we don't support
 *      them yet and refuse to silently mkdir-p. Revisit if/when multi-dir
 *      GGUF repos become common; for now reject explicitly.
 *
 *  Returns the input unchanged on success so callers can inline the call. */
export function sanitizeRfilename(f: string): string {
  if (!f) {
    throw new HFFileError("unsupported file path (empty): <empty>");
  }
  if (f.includes("\0")) {
    throw new HFFileError(`unsupported file path (NUL byte): ${JSON.stringify(f)}`);
  }
  if (f.includes("\\")) {
    throw new HFFileError(`unsupported file path (backslash): ${f}`);
  }
  if (f.startsWith("/")) {
    throw new HFFileError(`unsupported file path (absolute): ${f}`);
  }
  // `..` as a standalone segment would escape the parent dir. Reject any
  // occurrence of the literal `..` substring since we don't expect any
  // legitimate filename to contain it.
  if (f.split("/").some((seg) => seg === "..") || f.includes("..")) {
    throw new HFFileError(`unsupported file path (subdir or escape): ${f}`);
  }
  if (f.includes("/")) {
    throw new HFFileError(`unsupported file path (subdir or escape): ${f}`);
  }
  return f;
}

/** Map a Hugging Face `owner/repo` id to a filesystem-safe single-segment
 *  slug suitable for use as an immediate subdirectory under MODELS_DIR.
 *
 *  Why a slug: two different repos publishing a GGUF with the same basename
 *  (e.g. `Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf` mirrored by multiple users)
 *  used to collide on disk under the legacy bare-filename layout. Namespacing
 *  by `<owner>_<repo>` prevents the collision while keeping the directory
 *  structure flat enough to be human-navigable.
 *
 *  Rejects anything that could escape the parent dir:
 *    - empty strings
 *    - NUL bytes
 *    - backslashes
 *    - leading `/`, trailing `/`, more than one `/` (i.e. accept only `owner/repo`)
 *    - empty segments
 *    - any `..` substring in either segment (segment-wise *or* partial — we
 *      don't want `owner../repo` or `evil..`)
 *
 *  Returns `${owner}_${repo}` — a single path-safe segment. The `_` joiner
 *  is deterministic so callers can reconstruct the slug without lookup.
 *  Owner/repo names themselves may contain `.` and `-` (HF allows both). */
export function repoIdToSlug(repoId: string): string {
  if (typeof repoId !== "string" || repoId.length === 0) {
    throw new HFFileError(`invalid repoId (empty): ${JSON.stringify(repoId)}`);
  }
  if (repoId.includes("\0")) {
    throw new HFFileError(`invalid repoId (NUL byte): ${JSON.stringify(repoId)}`);
  }
  if (repoId.includes("\\")) {
    throw new HFFileError(`invalid repoId (backslash): ${repoId}`);
  }
  const parts = repoId.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new HFFileError(`invalid repoId (expected owner/repo): ${repoId}`);
  }
  for (const p of parts) {
    if (p.includes("..")) {
      throw new HFFileError(`invalid repoId (contains ..): ${repoId}`);
    }
    // Reject anything that isn't a plausible HF name character. HF allows
    // letters, digits, `.`, `-`, and `_`. `_` is our join separator, but HF
    // owner/repo names legitimately use underscores too — the slug stays
    // safe as a single path segment regardless of which side the `_`
    // originated in.
    if (!/^[A-Za-z0-9._-]+$/.test(p)) {
      throw new HFFileError(`invalid repoId (unsupported characters): ${repoId}`);
    }
  }
  return `${parts[0]}_${parts[1]}`;
}

// ──────────────────────────────────────────────────────────────────
// GGUF header inspection
// ──────────────────────────────────────────────────────────────────

const log = createLogger("modelPortal");

/**
 * Parse an HF upstream response body through a shared ingress schema. On
 * failure, emit a structured `schema-drift` warning AND throw so callers can
 * fail fast rather than silently shipping a malformed payload to consumers.
 *
 * `endpoint` is the logical /api/models/* path the current operation is
 * servicing — it's what surfaces in the thrown Error and the log line, so
 * downstream diagnostics can pinpoint the drift without inspecting internals.
 */
function parseIngressOrThrow<S extends ZodTypeAny>(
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

/** Safe-fallback metadata when parsing fails. Filename-derived fields
 *  remain accurate (quantization comes from the filename regardless). */
function fallbackMetadata(filename: string): OurGGUFMetadata {
  return {
    architecture: "unknown",
    contextLength: 4096,
    parameterCount: null,
    chatTemplate: null,
    quantization: quantFromFilename(filename),
    hasVision: false,
  };
}

/** Map @huggingface/gguf metadata dict → our GGUFMetadata shape. */
function extractMetadata(
  raw: Record<string, unknown>,
  filename: string,
  hasMmprojSibling: boolean,
): OurGGUFMetadata {
  const arch =
    typeof raw["general.architecture"] === "string"
      ? (raw["general.architecture"] as string)
      : "unknown";
  const ctxKey = `${arch}.context_length`;
  const ctxRaw = raw[ctxKey];
  const contextLength =
    typeof ctxRaw === "number" || typeof ctxRaw === "bigint"
      ? Number(ctxRaw)
      : 4096;
  const paramCountRaw = raw["general.parameter_count"];
  const parameterCount =
    typeof paramCountRaw === "number" || typeof paramCountRaw === "bigint"
      ? Number(paramCountRaw)
      : null;
  const chatTemplate =
    typeof raw["tokenizer.chat_template"] === "string"
      ? (raw["tokenizer.chat_template"] as string)
      : null;
  return {
    architecture: arch,
    contextLength,
    parameterCount,
    chatTemplate,
    quantization: quantFromFilename(filename),
    hasVision: hasMmprojSibling,
  };
}

/** Parse a GGUF file from disk — defensive: returns safe fallbacks on
 *  any failure so callers can always proceed with a preset. */
export async function parseGgufLocal(
  path: string,
  filename: string,
  hasMmprojSibling = false,
): Promise<OurGGUFMetadata> {
  try {
    const result = await gguf(path, { allowLocalFile: true });
    return extractMetadata(
      result.metadata as unknown as Record<string, unknown>,
      filename,
      hasMmprojSibling,
    );
  } catch (err) {
    log.warn(`parseGgufLocal failed for ${filename}: ${String(err)}`);
    const meta = fallbackMetadata(filename);
    meta.hasVision = hasMmprojSibling;
    return meta;
  }
}

/** Open a local GGUF and extract any HuggingFace `<owner>/<repo>` hints
 *  embedded in its general metadata. Different quant publishers stash the
 *  source repo under different keys — we inspect the well-known set:
 *
 *    general.url, general.source.url, general.source.repository,
 *    general.repo_url, general.repo, general.source.huggingface.repository
 *
 *  Returns deduplicated repo paths in source order. Empty array on parse
 *  failure (matcher will fall back to filename search). */
export async function inspectGgufHints(filePath: string): Promise<string[]> {
  let raw: Record<string, unknown>;
  try {
    const result = await gguf(filePath, { allowLocalFile: true });
    raw = result.metadata as unknown as Record<string, unknown>;
  } catch (err) {
    log.debug(`inspectGgufHints parse failed for ${filePath}: ${String(err)}`);
    return [];
  }
  return extractHFRepoHints(raw);
}

/** Pure: extract `<owner>/<repo>` paths from any HF URL embedded in the
 *  metadata. Exported for testing without disk I/O. */
export function extractHFRepoHints(raw: Record<string, unknown>): string[] {
  const HINT_KEYS = [
    "general.url",
    "general.source.url",
    "general.source.repository",
    "general.repo_url",
    "general.repo",
    "general.source.huggingface.repository",
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const key of HINT_KEYS) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const repo = parseHFRepoFromValue(value);
    if (repo && !seen.has(repo)) {
      seen.add(repo);
      out.push(repo);
    }
  }
  return out;
}

/** Accept either a full URL (`https://huggingface.co/owner/repo[/...]`) or a
 *  bare `owner/repo` slug. Returns canonical `owner/repo` or null. */
function parseHFRepoFromValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  // URL form
  const urlMatch = trimmed.match(/huggingface\.co\/([^/\s?#]+)\/([^/\s?#]+)/i);
  if (urlMatch) return `${urlMatch[1]}/${urlMatch[2]}`;
  // Bare slug form (single slash, no protocol, no whitespace)
  const slugMatch = trimmed.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (slugMatch) return `${slugMatch[1]}/${slugMatch[2]}`;
  return null;
}

/** Remote inspection — fetches enough of the file via HTTP range requests
 *  for the @huggingface/gguf library to parse the header. */
export async function inspectGgufRemote(
  repoId: string,
  filename: string,
  commitSha: string | null,
  hasMmprojSibling: boolean,
  authToken: string | undefined,
): Promise<OurGGUFMetadata> {
  sanitizeRfilename(filename);
  try {
    const rev = validateRev(commitSha ?? "main");
    const url = `https://huggingface.co/${encodeRepoId(repoId)}/resolve/${rev}/${encodeURIComponent(filename)}`;
    const result = await gguf(
      url,
      authToken
        ? { additionalFetchHeaders: { Authorization: `Bearer ${authToken}` } }
        : undefined,
    );
    const meta = extractMetadata(
      result.metadata as unknown as Record<string, unknown>,
      filename,
      hasMmprojSibling,
    );
    noteHFSuccess(repoId);
    return meta;
  } catch (err) {
    const cls = classifyHFError(err);
    const promote = noteHFFailure(repoId, cls);
    const sink = promote ? log.warn : log.debug;
    sink(`inspectGgufRemote failed for ${repoId}/${filename}: ${String(err)}`);
    const meta = fallbackMetadata(filename);
    meta.hasVision = hasMmprojSibling;
    return meta;
  }
}

// ──────────────────────────────────────────────────────────────────
// VRAM fit classifier
// ──────────────────────────────────────────────────────────────────

/** Rough traffic-light classifier for "will this model fit in free VRAM?".
 *  green  → model * 1.15 < freeVram (comfortable headroom)
 *  yellow → model < freeVram (tight — possibly with layer offloading)
 *  red    → model >= freeVram (won't fit with any sane gpu_layers)
 *  unknown → freeVram is not available (e.g. CPU-only host) */
export function vramFitClassifier(
  modelBytes: number,
  freeVramBytes: number | null,
): "green" | "yellow" | "red" | "unknown" {
  if (freeVramBytes == null) return "unknown";
  if (modelBytes * 1.15 < freeVramBytes) return "green";
  if (modelBytes < freeVramBytes) return "yellow";
  return "red";
}

// ──────────────────────────────────────────────────────────────────
// HF failure-log throttling
// ──────────────────────────────────────────────────────────────────

/** Classification used to decide log severity for HF-side errors.
 *  - "transient" → network timeout / 5xx / 429 (retry-safe, demote to debug
 *    unless repeating). Promoted to warn after 3 consecutive failures for
 *    the same repoId.
 *  - "auth" → 401 needs-token / 403 gated. Always warn — requires user action.
 *  - "other" → unknown / non-retry errors. Treated like "transient" for
 *    throttling (still promote after 3) so UI never goes quiet forever. */
export type HFErrorClass = "transient" | "auth" | "other";

const HF_WARN_PROMOTE_AFTER = 3;
const hfFailureCounter = new Map<string, number>();

/** Inspect an unknown error and classify it for log-severity routing. */
export function classifyHFError(err: unknown): HFErrorClass {
  if (err instanceof HFAuthError) {
    if (err.status === 401 || err.status === 403) return "auth";
    return "transient"; // 429 → retry-safe
  }
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string } | null)?.code;
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "EAI_AGAIN" ||
    code === "ENETUNREACH" ||
    code === "UND_ERR_SOCKET"
  ) {
    return "transient";
  }
  // "HF … failed: 5xx" / "HF … failed: 429"
  const statusMatch = msg.match(/failed:\s*(\d{3})/);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    if (status === 429 || status >= 500) return "transient";
  }
  return "other";
}

/** Record a failure for `repoId`. Returns true if the failure should be
 *  logged at .warn (auth errors always, transient after 3 in a row), or
 *  false if it should stay at .debug. */
export function noteHFFailure(repoId: string, kind: HFErrorClass): boolean {
  if (kind === "auth") return true;
  const next = (hfFailureCounter.get(repoId) ?? 0) + 1;
  hfFailureCounter.set(repoId, next);
  return next >= HF_WARN_PROMOTE_AFTER;
}

/** Reset a repo's consecutive-failure counter on a successful call. */
export function noteHFSuccess(repoId: string): void {
  hfFailureCounter.delete(repoId);
}

/** Test-only reset. Not part of the public API. */
export function _resetHFFailureCounterForTests(): void {
  hfFailureCounter.clear();
}

// ──────────────────────────────────────────────────────────────────
// Hugging Face Hub API client
// ──────────────────────────────────────────────────────────────────

const HF_API = "https://huggingface.co";
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 50;

type CacheEntry = { data: unknown; expiry: number };
const searchCache = new Map<string, CacheEntry>();

function pruneExpired<T>(cache: Map<string, { data: T; expiry: number }>): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (entry.expiry <= now) cache.delete(key);
  }
}

function cacheSet<T>(
  cache: Map<string, { data: T; expiry: number }>,
  key: string,
  data: T,
  ttlMs: number,
): void {
  // Re-insert semantic for LRU ordering (Map preserves insertion order).
  cache.delete(key);
  cache.set(key, { data, expiry: Date.now() + ttlMs });
  if (cache.size > SEARCH_CACHE_MAX) {
    pruneExpired(cache);
    while (cache.size > SEARCH_CACHE_MAX) {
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
function hfHeaders(): Record<string, string> {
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

async function hfFetch(url: string, init: RequestInit = {}): Promise<Response> {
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

// ──────────────────────────────────────────────────────────────────
// URL-interpolation guards: `rev` and `repoId` flow into HF URL paths
// and can come from client input (`commitSha`). Validate + encode.
// ──────────────────────────────────────────────────────────────────

/** Validate a revision ref before interpolating into an HF URL path.
 *  Accepts:
 *    - 40-char lowercase hex commit sha
 *    - simple refs (branches, tags, short SHAs) matching [a-zA-Z0-9_\-.]+
 *      up to a 40-char cap. No `/`, no `..`, no path separators.
 *  Returns the rev unchanged on success; throws on anything else. */
export function validateRev(rev: string): string {
  if (typeof rev !== "string" || rev.length === 0) {
    throw new Error(`invalid revision: ${JSON.stringify(rev)}`);
  }
  if (rev.length > 40) {
    throw new Error(`invalid revision: ${rev} (too long)`);
  }
  if (/^[a-f0-9]{40}$/.test(rev)) return rev;
  if (/^[a-zA-Z0-9_\-.]+$/.test(rev) && !rev.includes("..")) return rev;
  throw new Error(`invalid revision: ${rev}`);
}

/** Encode a repoId (`owner/repo`) for URL-path interpolation. Asserts
 *  exactly one `/` separator, then encodeURIComponent's each half. This
 *  preserves the `/` between owner and repo — HF's API treats `owner/repo`
 *  as a structural separator, not a path-component character. */
export function encodeRepoId(repoId: string): string {
  if (typeof repoId !== "string" || repoId.length === 0) {
    throw new Error(`invalid repoId: ${JSON.stringify(repoId)}`);
  }
  const parts = repoId.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`invalid repoId (expected owner/repo): ${repoId}`);
  }
  return `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
}

// ──────────────────────────────────────────────────────────────────
// Author avatar resolution. Separate cache: authors change extremely
// rarely, so TTL is long (6h) and the negative result (unknown) is
// cached just as aggressively to avoid hammering HF on obscure authors.
// ──────────────────────────────────────────────────────────────────

const AVATAR_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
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
  cacheSet(avatarCache, key, result, AVATAR_CACHE_TTL_MS);
  return result;
}

export type SearchSort = "trendingScore" | "downloads" | "likes" | "lastModified";

export interface SearchOptions {
  q?: string;
  sort?: SearchSort;
  direction?: -1 | 1;
  limit?: number;
  cursor?: string;
}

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
  cacheSet(searchCache, key, data, SEARCH_CACHE_TTL_MS);
  return data;
}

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
  // See the analogous pattern in `searchModels` above.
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

export interface WhoamiResult {
  username: string;
  tier: "free" | "pro" | "enterprise" | "unknown";
}

/** Validate an HF token via whoami-v2. Throws HFAuthError(401) on bad token. */
export async function validateToken(token: string): Promise<WhoamiResult> {
  const res = await fetch(`${HF_API}/api/whoami-v2`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new HFAuthError(401, "needs-token", "Invalid HF token");
  }
  if (!res.ok) throw new Error(`HF whoami failed: ${res.status}`);
  const r = parseIngressOrThrow(
    HFWhoamiResponseSchema,
    await res.json(),
    "/api/models/hf-token/status",
  );
  const plan = String(r.plan ?? "").toLowerCase();
  return {
    username: String(r.name ?? r.fullname ?? "unknown"),
    tier: plan.includes("pro")
      ? "pro"
      : plan.includes("enterprise")
        ? "enterprise"
        : plan === "free"
          ? "free"
          : "unknown",
  };
}

// ──────────────────────────────────────────────────────────────────
// Download coordinator
// ──────────────────────────────────────────────────────────────────

/** In-memory tracking of in-flight bundles (not persisted — bundles are
 *  ephemeral; per-file download progress persists in downloadManager). */
export interface Bundle {
  bundleId: string;
  repoId: string;
  primaryFilename: string;
  commitSha: string;
  blobSha256: string;
  sizeBytes: number;
  downloadIds: string[];
  parts: Array<{ filename: string; sha256: string; size: number; path: string; downloadId: string }>;
  mmprojFilename: string | null;
  splitParts: string[] | null;
  startedAt: number;
  status: "downloading" | "verifying" | "complete" | "error";
  /** MODELS_DIR at the moment the bundle was enqueued. Used as the finalize-
   *  time guard root so a `setModelsDir()` call mid-download can't invalidate
   *  a bundle whose part paths were built against the older root. */
  modelsRoot: string;
}

const bundles = new Map<string, Bundle>();

export interface StartModelDownloadInput {
  repoId: string;
  filename: string;
  commitSha?: string;
  includeMmproj?: boolean;
}

export interface StartModelDownloadResult {
  bundleId: string;
  downloadIds: string[];
  mmprojPrompt: boolean;
}

/** Begin a model download. Resolves HEAD, detects split + mmproj, and
 *  enqueues all necessary file downloads through downloadManager. */
export async function startModelDownload(
  input: StartModelDownloadInput,
): Promise<StartModelDownloadResult> {
  // Sanitize the user-supplied primary filename before anything else. If HF's
  // tree comes back with a subdir/escape in a sibling, it'll be caught later
  // when we enumerate splits/mmproj.
  sanitizeRfilename(input.filename);

  const repo = await getRepoInfo(input.repoId);
  const commitSha = input.commitSha ?? repo.sha;
  // Only trust siblings that pass sanitization. If HF returns an unsupported
  // path (subdir, escape, etc.), drop it from consideration rather than
  // throwing — unrelated siblings shouldn't block a legitimate primary file.
  const siblings = repo.siblings
    .map((s) => s.rfilename)
    .filter((s) => {
      try { sanitizeRfilename(s); return true; } catch { return false; }
    });

  const splitSet = detectSplitParts(input.filename, siblings);
  const mmprojSibling = detectMmprojSibling(siblings);
  const mmprojPrompt = mmprojSibling != null && input.includeMmproj === undefined;

  // Use crypto.randomUUID() for consistency with downloadManager and to get
  // collision-resistant IDs (the previous Math.random slice was only ~30 bits
  // of entropy — plenty for a handful of concurrent bundles, but worth
  // strengthening while we're touching this path).
  const bundleId = crypto.randomUUID();

  // Pre-flight: confirm the configured MODELS_DIR exists. paths.ts mkdir-p's
  // it on startup and again whenever setModelsDir() accepts a new value, so
  // this should only fail if someone removed the directory out-of-band.
  const modelsRoot = getModelsDir();
  try {
    statSync(modelsRoot);
  } catch {
    throw new Error("MODELS_DIR does not exist and could not be created");
  }

  const filesToDownload: string[] = splitSet ?? [input.filename];
  if (mmprojSibling && input.includeMmproj) filesToDownload.push(mmprojSibling);

  // Namespace every downloaded file by <owner>_<repo>/ subdir. Prevents the
  // basename-collision bug where two different HF repos publishing a GGUF
  // with the same filename would overwrite each other on disk (and unlink
  // each other on delete). `repoIdToSlug` validates the repoId shape.
  const ownerSlug = repoIdToSlug(input.repoId);

  const parts: Bundle["parts"] = [];
  const downloadIds: string[] = [];
  const token = getHfToken();

  try {
    for (const f of filesToDownload) {
      // Final sanity check before any filesystem/URL interpolation — resolveFile
      // also sanitizes, but doing it here too means destPath is safe before we
      // call join().
      sanitizeRfilename(f);
      const resolved = await resolveFile(input.repoId, f, commitSha);
      // Intended final destination — finalizeBundle moves the file here after
      // SHA verification. Namespaced by <owner>_<repo>/ subdir; mkdir-p happens
      // inside finalizeBundle right before the move so the race between
      // enqueue and finalize stays tight.
      const destPath = join(modelsRoot, ownerSlug, f);

      // Collision guard (defense in depth): the subdir namespace should
      // already prevent same-(owner, repo) double-installs from stomping
      // each other, but if a stale file is sitting at destPath from a prior
      // botched run AND no installed_models row references it, refuse to
      // start. Legitimate re-installs of the same (repoId, filename) are
      // allowed through — upsertInstalledModel updates the existing row.
      if (existsSync(destPath)) {
        const existing = storeGet(input.repoId, f);
        if (!existing || existing.modelPath !== destPath) {
          throw new Error(
            `Refusing to overwrite ${destPath}: file exists and is not registered to ${input.repoId}/${f}. Remove it manually or register it before retrying.`,
          );
        }
      }
      // Auth: only send Authorization header if NOT a pre-signed CDN URL.
      // HF's CDN (cdn-lfs.hf.co) signs URLs via query string — adding
      // Authorization on top can 400 the request.
      const shouldAuth = token && !resolved.downloadUrl.includes("cdn-lfs.hf.co");
      const entry = await downloadManager.startDownload(
        resolved.downloadUrl,
        // Pass only the basename — downloadManager strips directory components
        // anyway. The manager places files in its own downloadDir; Task 11
        // moves them to MODELS_DIR after SHA verification.
        f.includes("/") ? f.split("/").pop()! : f,
        shouldAuth ? { extraHeaders: { Authorization: `Bearer ${token}` } } : undefined,
      );
      const dlId = entry.id;
      downloadIds.push(dlId);
      parts.push({
        filename: f,
        sha256: resolved.blobSha256,
        size: resolved.sizeBytes,
        path: destPath,
        downloadId: dlId,
      });
    }
  } catch (err) {
    // Roll back: cancel any downloads that were already enqueued so we don't
    // leave orphan EasyDL instances pulling gigabytes with no bundle record.
    for (const id of downloadIds) {
      try {
        downloadManager.cancelDownload(id);
      } catch {
        // best-effort — ignore cancel errors
      }
    }
    throw err;
  }

  const primary = parts.find((p) => p.filename === input.filename) ?? parts[0];
  bundles.set(bundleId, {
    bundleId,
    repoId: input.repoId,
    primaryFilename: input.filename,
    commitSha,
    blobSha256: primary.sha256,
    sizeBytes: primary.size,
    downloadIds,
    parts,
    mmprojFilename: mmprojSibling && input.includeMmproj ? mmprojSibling : null,
    splitParts: splitSet ?? null,
    startedAt: Date.now(),
    status: "downloading",
    modelsRoot,
  });

  return { bundleId, downloadIds, mmprojPrompt };
}

export function getBundle(bundleId: string): Bundle | undefined {
  return bundles.get(bundleId);
}

/** Look up the bundle whose parts include this downloadId. */
export function findBundleByDownloadId(downloadId: string): Bundle | undefined {
  for (const b of bundles.values()) {
    if (b.downloadIds.includes(downloadId)) return b;
  }
  return undefined;
}

// ──────────────────────────────────────────────────────────────────
// Finalization — SHA verify, move, preset upsert, SQLite insert
// ──────────────────────────────────────────────────────────────────

const HF_PRESETS_PATH = join(SERVER_DATA_DIR, "hf-presets.json");

/** Effective hf-presets.json path — test override wins if set. Kept as a
 *  function (not a captured const) so `__setHFPresetsPathForTest` swaps the
 *  path for all preset reads/writes in this module, not just `scanModelsDir`. */
function currentHFPresetsPath(): string {
  return _scanHFPresetsPathOverride ?? HF_PRESETS_PATH;
}

/** Stream a file through sha256 and return the hex digest. Uses `pipeline()`
 *  from `node:stream/promises` so stream errors (including the rare "error
 *  after data events" case) reject deterministically and cleanly tear down
 *  both source stream and hash transform. I/O errors (ENOENT, read failures,
 *  etc.) propagate. */
export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex").toLowerCase();
}

async function verifyFileSha256(filePath: string, expected: string): Promise<boolean> {
  const actual = await computeFileSha256(filePath);
  return actual === expected.toLowerCase();
}

/** Generate a stable, deterministic preset id for a (repoId, filename) pair.
 *
 *  Known cosmetic defect: when both repoId and filename contain "GGUF"
 *  (common case — e.g. `unsloth/Qwen3-8B-GGUF` + `Qwen3-8B-Q4_K_M.gguf`),
 *  the resulting id has the slug token "gguf" twice:
 *    hf-unsloth-qwen3-8b-gguf-qwen3-8b-q4-k-m-gguf
 *
 *  Left as-is deliberately (deferred item #13 — filed as "Low — polish"):
 *    - The id is never rendered in the UI; users don't see it.
 *    - presetIdFor is a stability contract. `hf-presets.json` entries,
 *      `installed_models.preset_id`, and `preset-overrides.json` keys all
 *      key on the exact output. The Update button (commit 60ed61d) relies
 *      on this invariant: a given (repoId, filename) must produce the same
 *      id across sessions / upgrades / commit-sha bumps.
 *    - Any dedup strategy (strip trailing -gguf, de-duplicate adjacent
 *      slug tokens, etc.) would shift existing users' preset ids and
 *      orphan their `preset-overrides.json` tuning settings without a
 *      data migration. Not worth the risk for a cosmetic issue.
 *
 *  If ever revisited, couple with a one-shot migration of `hf-presets.json`
 *  (id rewrite), `installed_models.preset_id`, and `preset-overrides.json`
 *  keys so none of the three desync. */
export function presetIdFor(repoId: string, filename: string): string {
  const cleaned = `${repoId}-${filename}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `hf-${cleaned}`.replace(/-+/g, "-").replace(/^-|-$/g, "");
}

/** Atomic remove from hf-presets.json by preset id. No-op if id is absent. */
export function removeHFPresetById(presetId: string): boolean {
  const path = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(path, []);
  const next = all.filter((p) => p.id !== presetId);
  if (next.length === all.length) return false;
  saveJson(path, next);
  reloadHFPresets();
  return true;
}

/** Atomic upsert into hf-presets.json. */
export async function upsertHFPreset(preset: HFPreset): Promise<void> {
  const path = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(path, []);
  const idx = all.findIndex((p) => p.id === preset.id);
  if (idx >= 0) all[idx] = preset;
  else all.push(preset);
  saveJson(path, all);
  reloadHFPresets();
}

/** Called when every part of a bundle has finished downloading.
 *  Verifies SHA256 for each, moves files from ~/Downloads to MODELS_DIR,
 *  parses GGUF metadata from the primary file, creates an HFPreset, and
 *  writes the installed_models row. Removes the bundle from the in-memory
 *  map on both success and failure. */
export async function finalizeBundle(bundleId: string): Promise<InstalledModel> {
  const bundle = bundles.get(bundleId);
  if (!bundle) throw new Error(`Unknown bundleId: ${bundleId}`);

  // Cancel race: if the bundle was cancelled or errored between part completion
  // and the invocation of finalizeBundle (the completion handler in
  // routes/models.ts already guards this, but we defend here too in case the
  // function is called from another entry point), bail out with a no-op. We
  // return a deliberately bogus minimal result to satisfy the return type —
  // callers should check bundle state before expecting installed rows.
  if (bundle.status !== "downloading") {
    throw new Error(
      `finalizeBundle called on bundle in status=${bundle.status}; skipping (likely cancelled mid-finalize)`,
    );
  }

  try {
    bundle.status = "verifying";
    modelPortalEvents.emit("download.verifying", {
      bundleId,
      filename: bundle.primaryFilename,
    });

    // Verify and move every part. `part.path` is the intended MODELS_DIR
    // destination; the actual download lives at downloadManager's entry.destPath.
    for (const part of bundle.parts) {
      // Defense in depth: the filename was sanitized before entering the bundle,
      // but re-assert that the destination path still lives under MODELS_DIR
      // before rename(). This catches any future regression where part.path
      // could be constructed from an unsanitized source.
      // Use the bundle's snapshot of MODELS_DIR at enqueue time, not the
      // currently-configured value. If the user changed the path mid-download,
      // the bundle's part paths are still under the OLD root — that's fine,
      // existing rows store absolute modelPath so they stay reachable. The
      // startsWith check exists to catch unsanitized-path regressions, not to
      // re-enforce the runtime setting.
      if (!part.path.startsWith(bundle.modelsRoot + sep) && part.path !== bundle.modelsRoot) {
        throw new HFFileError(
          `refusing to finalize to path outside bundle MODELS_DIR root: ${part.path}`,
        );
      }
      const entry = downloadManager.getDownload(part.downloadId);
      const sourcePath = entry?.destPath ?? part.path; // fallback (shouldn't happen)
      const ok = await verifyFileSha256(sourcePath, part.sha256);
      if (!ok) {
        try { await unlink(sourcePath); } catch { /* best-effort */ }
        const err = `SHA256 mismatch on ${part.filename}`;
        modelPortalEvents.emit("download.error", {
          bundleId,
          downloadId: part.downloadId,
          filename: part.filename,
          error: err,
          retriable: true,
        });
        bundle.status = "error";
        throw new Error(err);
      }
      // Move (rename) from downloadDir to MODELS_DIR if different
      if (sourcePath !== part.path) {
        // Ensure the <owner>_<repo>/ subdirectory exists before the rename.
        // mkdir-p is idempotent; doing it per-part is cheap and keeps each
        // part's finalization self-contained (so one part's failure doesn't
        // leave a sibling's target directory unprepared).
        await mkdir(dirname(part.path), { recursive: true });
        try {
          await rename(sourcePath, part.path);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EXDEV") {
            await copyFile(sourcePath, part.path);
            await unlink(sourcePath);
          } else {
            throw err;
          }
        }
      }
    }

    const primary = bundle.parts.find((p) => p.filename === bundle.primaryFilename)!;
    const mmprojPart = bundle.mmprojFilename
      ? bundle.parts.find((p) => p.filename === bundle.mmprojFilename)
      : null;

    // Parse GGUF metadata from the final file
    const ggufMetadata = await parseGgufLocal(primary.path, primary.filename, !!mmprojPart);

    // Auto-create preset using the existing HFPreset shape
    const presetId = presetIdFor(bundle.repoId, bundle.primaryFilename);
    const repoTail = bundle.repoId.split("/").pop() ?? bundle.repoId;
    const preset: HFPreset = {
      id: presetId,
      label: `${repoTail} (${ggufMetadata.quantization})`,
      description: `Auto-added from Hugging Face: ${bundle.repoId}`,
      modelPath: primary.path,
      contextSize: ggufMetadata.contextLength,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
      gpuLayers: 999,
      nativeToolCalling: true,
      mmproj: mmprojPart?.path,
      vision: !!mmprojPart,
    };
    await upsertHFPreset(preset);

    // splitPaths holds ONLY the secondary split parts — the primary path is
    // already captured in `modelPath` (installed.modelPath = primary.path).
    // Keeping the primary out of splitPaths avoids duplicate unlink() attempts
    // in `deleteInstalled` and a duplicate basename in `scanModelsDir`'s
    // companion set. If the bundle has no split parts, splitPaths is [].
    const splitPaths = bundle.splitParts
      ? bundle.parts
          .filter((p) => p.filename !== bundle.mmprojFilename && p.filename !== bundle.primaryFilename)
          .map((p) => p.path)
      : null;

    const installed: InstalledModel = {
      repoId: bundle.repoId,
      filename: bundle.primaryFilename,
      commitSha: bundle.commitSha,
      blobSha256: primary.sha256,
      sizeBytes: primary.size,
      modelPath: primary.path,
      mmprojPath: mmprojPart?.path ?? null,
      splitParts: splitPaths,
      ggufMetadata,
      presetId,
      installedAt: Date.now(),
      lastCheckedAt: Date.now(),
    };
    upsertInstalledModel(installed);

    bundle.status = "complete";
    modelPortalEvents.emit("download.complete", { bundleId, installedModel: installed });
    return installed;
  } finally {
    // Always evict the bundle from the in-memory map — success OR failure.
    // Prevents the Map from growing unbounded across long-running sessions.
    bundles.delete(bundleId);
  }
}

// ── Bundle lifecycle controls ────────────────────────────────────

/** Pause all downloads in a bundle. Returns true on success, false if bundle missing. */
export function pauseBundle(bundleId: string): boolean {
  const b = bundles.get(bundleId);
  if (!b) return false;
  for (const id of b.downloadIds) downloadManager.pauseDownload(id);
  return true;
}

/** Resume all paused downloads in a bundle. Returns true on success, false if bundle missing. */
export function resumeBundle(bundleId: string): boolean {
  const b = bundles.get(bundleId);
  if (!b) return false;
  for (const id of b.downloadIds) downloadManager.resumeDownload(id);
  return true;
}

/** Cancel a bundle: stops all downloads and removes partial files.
 *  Returns true on success, false if bundle missing.
 *
 *  Note: the update handler in routes/models.ts filters out non-"downloading"
 *  bundles, so setting status to "error" here also short-circuits any still-
 *  in-flight part-completion events that race with cancel. */
export async function cancelBundle(bundleId: string): Promise<boolean> {
  const b = bundles.get(bundleId);
  if (!b) return false;
  // Flag the bundle as terminal BEFORE awaiting anything. Any concurrent
  // downloadManager "update" events that fire for this bundle's parts will
  // now see status !== "downloading" and skip the doneSet/finalize path.
  b.status = "error";
  for (const id of b.downloadIds) {
    try { downloadManager.cancelDownload(id); } catch { /* best-effort */ }
  }
  for (const p of b.parts) {
    try { await unlink(p.path); } catch { /* best-effort */ }
  }
  bundles.delete(bundleId);
  return true;
}

// ──────────────────────────────────────────────────────────────────
// Update checker
// ──────────────────────────────────────────────────────────────────

export interface LatestFileStatus {
  sha: string;         // repo-level sha
  blobSha256: string;
  sizeBytes: number;
}

/** Pure: compare an installed row against the latest repo state. */
export function computeUpdate(installed: InstalledModel, latest: LatestFileStatus): UpdateStatus {
  const hasUpdate = installed.blobSha256.toLowerCase() !== latest.blobSha256.toLowerCase();
  return {
    repoId: installed.repoId,
    filename: installed.filename,
    currentCommitSha: installed.commitSha,
    currentBlobSha256: installed.blobSha256,
    latestCommitSha: latest.sha,
    latestBlobSha256: latest.blobSha256,
    hasUpdate,
    sizeDelta: hasUpdate ? latest.sizeBytes - installed.sizeBytes : null,
  };
}

const updateCheckedAt = new Map<string, number>();
let lastResults: UpdateStatus[] = [];
let lastResultsToken = 0;
/** In-flight update-check slot. `token` is a monotonic id used to gate
 *  `lastResults` writes: only the highest-token completion is allowed to
 *  update shared state, so a stale non-force run can't clobber a newer
 *  force run's result. `force` lets us short-circuit reuse decisions. */
let inflightUpdateCheck: { promise: Promise<UpdateStatus[]>; force: boolean; token: number } | null = null;
let updateCheckTokenSeq = 0;

/** Return the last cached update-check results (synchronous). */
export function getCachedUpdates(): UpdateStatus[] {
  return lastResults;
}

/** Walk every installed model, fetch repo info + tree, compute update status.
 *  Per-repo debounced to UPDATE_CHECK_DEBOUNCE_MS; force=true bypasses.
 *
 *  Concurrency rules (addresses the force-race that previously let two
 *  runs race and stomp each other's `lastResults`):
 *    - No in-flight:                            start a fresh run.
 *    - In-flight force=true:                    reuse it regardless of new
 *                                               caller's force flag (force
 *                                               is a strict superset).
 *    - In-flight force=false, new caller force=false: reuse (old behavior).
 *    - In-flight force=false, new caller force=true:  start a NEW run. Both
 *                                               runs will finish; the newer
 *                                               run's token is higher, so
 *                                               only its completion writes
 *                                               `lastResults`. Earlier non-
 *                                               force callers still get the
 *                                               first run's resolved value. */
// Deliberately NOT `async`: an async wrapper would produce a fresh Promise on
// every call, defeating the single-flight promise-identity invariant (two
// concurrent callers with the same force semantics must receive the same
// underlying promise, observable via `p1 === p2`).
export function checkForUpdates(
  installed: InstalledModel[],
  force = false,
): Promise<UpdateStatus[]> {
  if (inflightUpdateCheck) {
    // If an in-flight run exists and either the new caller doesn't want force,
    // or the in-flight run is itself force, reuse it.
    if (!force || inflightUpdateCheck.force) {
      return inflightUpdateCheck.promise;
    }
    // Otherwise (non-force in-flight + force requested) fall through to start
    // a second run; token-gating on the lastResults write keeps state sane.
  }

  const token = ++updateCheckTokenSeq;
  const promise = (async () => {
    const out: UpdateStatus[] = [];
    const now = Date.now();

    // Pass through rows that weren't fully tracked (adopted legacy files have
    // empty commit/blob sha). Surfacing them as hasUpdate=false keeps them
    // visible in the UI without false-positive "update available" noise.
    const trackable: InstalledModel[] = [];
    for (const m of installed) {
      if (!m.commitSha || !m.blobSha256) {
        out.push({
          repoId: m.repoId,
          filename: m.filename,
          currentCommitSha: m.commitSha,
          currentBlobSha256: m.blobSha256,
          latestCommitSha: "",
          latestBlobSha256: "",
          hasUpdate: false,
          sizeDelta: null,
        });
        continue;
      }
      trackable.push(m);
    }

    // Group by repoId to batch tree calls
    const byRepo = new Map<string, InstalledModel[]>();
    for (const m of trackable) {
      const arr = byRepo.get(m.repoId) ?? [];
      arr.push(m);
      byRepo.set(m.repoId, arr);
    }

    for (const [repoId, models] of byRepo) {
      const lastChecked = updateCheckedAt.get(repoId) ?? 0;
      if (!force && now - lastChecked < UPDATE_CHECK_DEBOUNCE_MS) {
        for (const m of models) {
          const prior = lastResults.find((r) => r.repoId === m.repoId && r.filename === m.filename);
          out.push(prior ?? {
            repoId: m.repoId,
            filename: m.filename,
            currentCommitSha: m.commitSha,
            currentBlobSha256: m.blobSha256,
            latestCommitSha: m.commitSha,
            latestBlobSha256: m.blobSha256,
            hasUpdate: false,
            sizeDelta: null,
          });
        }
        continue;
      }

      try {
        const repo = await getRepoInfo(repoId);
        const allSameSha = models.every((m) => m.commitSha === repo.sha);
        if (allSameSha) {
          for (const m of models) {
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
          }
          updateCheckedAt.set(repoId, now);
          continue;
        }

        const tree = await getRepoTree(repoId, repo.sha);
        for (const m of models) {
          const entry = tree.find((t) => t.rfilename === m.filename);
          if (!entry || !entry.lfs) {
            out.push(computeUpdate(m, { sha: repo.sha, blobSha256: m.blobSha256, sizeBytes: m.sizeBytes }));
            continue;
          }
          out.push(computeUpdate(m, {
            sha: repo.sha,
            blobSha256: entry.lfs.sha256,
            sizeBytes: entry.lfs.size,
          }));
        }
        updateCheckedAt.set(repoId, now);
        noteHFSuccess(repoId);
      } catch (err) {
        const cls = classifyHFError(err);
        const promote = noteHFFailure(repoId, cls);
        const sink = promote ? log.warn : log.debug;
        sink(`update check failed for ${repoId}: ${String(err)}`);
        for (const m of models) {
          const prior = lastResults.find((r) => r.repoId === m.repoId && r.filename === m.filename);
          out.push(prior ?? {
            repoId: m.repoId,
            filename: m.filename,
            currentCommitSha: m.commitSha,
            currentBlobSha256: m.blobSha256,
            latestCommitSha: m.commitSha,
            latestBlobSha256: m.blobSha256,
            hasUpdate: false,
            sizeDelta: null,
          });
        }
      }
    }

    try {
      // Token-gate the shared-state writes: if a newer run has already landed
      // its results, drop ours on the floor. This prevents a stale non-force
      // run from clobbering a fresher force run's output.
      if (token >= lastResultsToken) {
        lastResults = out;
        lastResultsToken = token;
        const withUpdate = out.filter((u) => u.hasUpdate);
        modelPortalEvents.emit("updates.checked", { total: out.length, withUpdate: withUpdate.length });
        if (withUpdate.length > 0) {
          modelPortalEvents.emit("updates.found", { updates: withUpdate });
        }
      }
      return out;
    } finally {
      // Only null the slot if it still points at OUR run — a later force=true
      // caller may have already replaced it with its own in-flight entry.
      if (inflightUpdateCheck && inflightUpdateCheck.token === token) {
        inflightUpdateCheck = null;
      }
    }
  })();

  inflightUpdateCheck = { promise, force, token };
  return promise;
}

/** Test-only reset of the update-check single-flight state. */
export function _resetUpdateCheckStateForTests(): void {
  lastResults = [];
  lastResultsToken = 0;
  inflightUpdateCheck = null;
  updateCheckTokenSeq = 0;
  updateCheckedAt.clear();
}

// ──────────────────────────────────────────────────────────────────
// Installed inventory operations
// ──────────────────────────────────────────────────────────────────

export function listInstalled(): InstalledModel[] {
  return storeListInstalled();
}

/** Delete an installed model — file(s), SQLite row, and its auto-preset.
 *  Refuses (throws 409-tagged error) if the preset is the active one. */
export async function deleteInstalled(repoId: string, filename: string): Promise<void> {
  const m = storeGet(repoId, filename);
  if (!m) {
    const err = new Error(`Installed model not found: ${repoId}/${filename}`);
    (err as Error & { status?: number }).status = 404;
    throw err;
  }

  const active = getActivePresetId();
  if (active === m.presetId) {
    const err = new Error("Cannot delete the active model — swap to another preset first.");
    (err as Error & { status?: number }).status = 409;
    throw err;
  }

  try { await unlink(m.modelPath); } catch {}
  if (m.splitParts) for (const p of m.splitParts) { try { await unlink(p); } catch {} }
  if (m.mmprojPath) { try { await unlink(m.mmprojPath); } catch {} }

  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  saveJson(presetsPath, all.filter((p) => p.id !== m.presetId));
  reloadHFPresets();

  storeDelete(repoId, filename);
}

export interface ScanResult {
  /** Existing preset, no DB row → row inserted. */
  adopted: number;
  /** No preset, bare GGUF on disk → preset+row minted. */
  autoRegistered: number;
  /** Preset's modelPath missing on disk → preset+row removed. */
  prunedPresets: number;
  /** Residual GGUFs that couldn't be auto-registered (parse + upsert failure).
   *  Expected to be empty under normal operation. */
  orphans: string[];
}

// Test-only overrides for reconcileModels. Default to the module-level constants;
// swap in a temp dir / JSON path via __setModelsDirForTest / __setHFPresetsPathForTest
// so reconciliation tests can set up controlled filesystems without touching
// the real ~/models or server/data/hf-presets.json.
let _scanModelsDirOverride: string | null = null;
let _scanHFPresetsPathOverride: string | null = null;

/** Test-only: override MODELS_DIR for `reconcileModels`. */
export function __setModelsDirForTest(path: string | null): void {
  _scanModelsDirOverride = path;
}

/** Test-only: override the hf-presets.json path `reconcileModels` reads. */
export function __setHFPresetsPathForTest(path: string | null): void {
  _scanHFPresetsPathOverride = path;
}

/** Derive a stable `local/<namespace>` repoId for a bare GGUF orphan. The
 *  parent directory basename is preferred (HF-downloaded models always live
 *  under `MODELS_DIR/<owner>_<repo>/`, so a user-copied `foo/bar.gguf` gets
 *  `local/foo`). Files directly under MODELS_DIR fall back to the GGUF
 *  filename stem so each one gets its own namespace rather than colliding
 *  under `local/<modelsDirBasename>`. */
export function localRepoIdFor(absPath: string, modelsDir: string): string {
  const parentDir = dirname(absPath);
  if (parentDir === modelsDir) {
    return `local/${basename(absPath).replace(/\.gguf$/i, "")}`;
  }
  return `local/${basename(parentDir)}`;
}

/** Prune presets whose modelPath no longer exists on disk, along with any
 *  installed_models row pointing at the same presetId and any
 *  preset-overrides entry keyed on the dead id. Returns the number of
 *  presets removed.
 *
 *  Called AFTER the disk walk succeeds (see `reconcileModels`) so a
 *  transiently unavailable MODELS_DIR (NFS/SMB hiccup) doesn't silently
 *  wipe every preset on that mount. */
async function pruneDanglingPresets(): Promise<number> {
  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  const alive: HFPreset[] = [];
  const deadIds = new Set<string>();
  for (const p of all) {
    if (existsSync(p.modelPath)) {
      alive.push(p);
    } else {
      deadIds.add(p.id);
    }
  }
  if (deadIds.size === 0) return 0;
  saveJson(presetsPath, alive);
  reloadHFPresets();
  for (const row of storeListInstalled()) {
    if (deadIds.has(row.presetId)) {
      storeDelete(row.repoId, row.filename);
    }
  }
  // Clear any inference-tuning overrides keyed on dead preset ids so the user
  // doesn't accumulate stale entries in preset-overrides.json that can never
  // apply again (re-registration mints a fresh presetId).
  for (const id of deadIds) clearOverridesFor(id);
  return deadIds.size;
}

/** Reconcile MODELS_DIR with the HF preset list and installed_models table.
 *
 *  Three passes (in order):
 *    1. Prune — preset.modelPath missing on disk → remove preset + its row.
 *    2. Adopt — file matches an existing preset's modelPath but has no row
 *       → insert a stub `installed_models` row. (Legacy flow; still used for
 *       presets authored before auto-register existed.)
 *    3. Auto-register — file with no matching preset → parseGgufLocal, pair
 *       any `mmproj*.gguf` sibling in the same directory, mint a new
 *       HFPreset with `repoId = local/<parent-dir-basename>`, write both
 *       the preset and the installed_models row. parseGgufLocal falls back
 *       to filename-derived metadata on read failure, so this pass rarely
 *       produces residual orphans.
 *
 *  `knownCompanions` (basenames of every mmproj / split-part referenced by
 *  existing installed rows or presets) is consulted before auto-registering
 *  to avoid treating a legitimate companion as a standalone model. Newly
 *  auto-registered mmproj pairings feed back into the set as we iterate so
 *  a file's own paired mmproj doesn't end up re-registered as a second
 *  primary later in the same walk.
 *
 *  Non-GGUF files are ignored entirely. */
export async function reconcileModels(): Promise<ScanResult> {
  const modelsDir = _scanModelsDirOverride ?? getModelsDir();
  const presetsPath = currentHFPresetsPath();

  // Two-layout walk: legacy bare-filename installs live directly under
  // MODELS_DIR; new-style (post-Cluster B-1) installs live under
  // MODELS_DIR/<owner>_<repo>/. Walk both in the same pass so existing rows
  // stay discoverable while new rows land correctly. We only descend one
  // level — deeper nesting isn't a layout we emit, and recursing further
  // would pick up unrelated garbage.
  //
  // The readdir() must succeed before we prune — if MODELS_DIR itself is
  // transiently unavailable (unmounted NFS share), throwing here skips the
  // prune pass entirely rather than silently nuking every preset on that
  // mount.
  const entries = await readdir(modelsDir, { withFileTypes: true });
  const prunedPresets = await pruneDanglingPresets();
  const ggufPaths: string[] = [];
  for (const ent of entries) {
    const entPath = join(modelsDir, ent.name);
    if (ent.isFile() && ent.name.endsWith(".gguf")) {
      ggufPaths.push(entPath);
    } else if (ent.isDirectory()) {
      // Descend exactly one level — the <owner>_<repo> namespace dir.
      try {
        const nested = await readdir(entPath, { withFileTypes: true });
        for (const n of nested) {
          if (n.isFile() && n.name.endsWith(".gguf")) {
            ggufPaths.push(join(entPath, n.name));
          }
        }
      } catch {
        // Unreadable subdir — skip rather than fail the whole scan.
      }
    }
  }

  const orphans: string[] = [];
  const newlyRegisteredRepoIds = new Set<string>();
  let adopted = 0;
  let autoRegistered = 0;

  const hfPresets = loadJson<HFPreset[]>(presetsPath, []);
  const indexed = storeListInstalled();

  // Build the known-companion basename set. mmproj paths and split-part paths
  // may be absolute filesystem paths; we key on basename so the lookup matches
  // the raw `readdir` entries.
  const knownCompanions = new Set<string>();
  for (const i of indexed) {
    if (i.mmprojPath) knownCompanions.add(basename(i.mmprojPath));
    if (i.splitParts) {
      for (const p of i.splitParts) if (p) knownCompanions.add(basename(p));
    }
  }
  for (const p of hfPresets) {
    if (p.mmproj) knownCompanions.add(basename(p.mmproj));
  }

  for (const fullPath of ggufPaths) {
    const f = basename(fullPath);
    if (indexed.some((i) => i.modelPath === fullPath)) continue;
    // Companion files referenced from existing installs/presets aren't orphans.
    if (knownCompanions.has(f)) continue;
    const matchingPreset = hfPresets.find((p) => p.modelPath === fullPath);
    if (matchingPreset) {
      upsertInstalledModel({
        // Adoption uses the same repoId derivation as auto-register so an
        // adopted file and a re-auto-registered file get a consistent id
        // across scan-history (rather than `local/unknown` vs `local/foo`).
        repoId: localRepoIdFor(fullPath, modelsDir),
        filename: f,
        commitSha: "",
        blobSha256: "",
        sizeBytes: statSync(fullPath).size,
        modelPath: fullPath,
        mmprojPath: matchingPreset.mmproj ?? null,
        splitParts: null,
        ggufMetadata: {
          architecture: "unknown",
          contextLength: matchingPreset.contextSize ?? 4096,
          parameterCount: null,
          chatTemplate: null,
          quantization: quantFromFilename(f),
          hasVision: !!matchingPreset.mmproj,
        },
        presetId: matchingPreset.id,
        installedAt: Date.now(),
        lastCheckedAt: null,
      });
      adopted++;
      continue;
    }

    // mmproj GGUFs are companions — standalone they're unusable, and
    // registering one as a primary would confuse the UI. If there's any
    // non-mmproj primary in the same directory, silently skip: either it
    // will pair with this mmproj when auto-registered later in the same
    // walk, or it was adopted/indexed previously (in which case its row or
    // preset already accounts for companions). With no sibling primary it's
    // a genuine orphan — surface for ops visibility.
    if (/mmproj/i.test(f)) {
      const fileDir = dirname(fullPath);
      const hasSiblingPrimary = ggufPaths.some(
        (p) => p !== fullPath && dirname(p) === fileDir && !/mmproj/i.test(basename(p)),
      );
      if (hasSiblingPrimary) continue;
      orphans.push(fullPath);
      continue;
    }

    // Auto-register pass.
    try {
      const fileDir = dirname(fullPath);
      const mmprojSibling = ggufPaths.find(
        (p) => p !== fullPath && dirname(p) === fileDir && /mmproj/i.test(basename(p)),
      );
      const metadata = await parseGgufLocal(fullPath, f, !!mmprojSibling);
      const repoId = localRepoIdFor(fullPath, modelsDir);
      const presetId = presetIdFor(repoId, f);
      const repoTail = repoId.split("/").pop() ?? repoId;
      const preset: HFPreset = {
        id: presetId,
        label: `${repoTail} (${metadata.quantization})`,
        description: `Auto-registered local model: ${fullPath}`,
        modelPath: fullPath,
        contextSize: metadata.contextLength,
        flashAttention: true,
        jinja: false,
        noContextShift: false,
        gpuLayers: 999,
        nativeToolCalling: true,
        mmproj: mmprojSibling,
        vision: !!mmprojSibling,
      };
      await upsertHFPreset(preset);
      upsertInstalledModel({
        repoId,
        filename: f,
        commitSha: "",
        blobSha256: "",
        sizeBytes: statSync(fullPath).size,
        modelPath: fullPath,
        mmprojPath: mmprojSibling ?? null,
        splitParts: null,
        ggufMetadata: metadata,
        presetId,
        installedAt: Date.now(),
        lastCheckedAt: null,
      });
      // Prevent the mmproj sibling from being seen as an unpaired orphan or
      // standalone primary later in this same walk.
      if (mmprojSibling) knownCompanions.add(basename(mmprojSibling));
      autoRegistered++;
      newlyRegisteredRepoIds.add(repoId);
    } catch (err) {
      log.warn(`auto-register failed for ${fullPath}: ${String(err)}`);
      orphans.push(fullPath);
    }
  }
  // Background pass: try to match every newly auto-registered orphan back to
  // its source HF repo (per-file SHA verify). Fire-and-forget so reconcile
  // returns immediately; the matcher mutates installed rows in place when a
  // match is confirmed. Skipped entirely when no new orphans surfaced.
  if (newlyRegisteredRepoIds.size > 0) {
    fireAndForget(
      // Imported lazily to keep this module's import graph free of the
      // matcher (which itself imports from this module).
      import("./orphanMatcher.js").then((m) => m.matchAllOrphans(newlyRegisteredRepoIds)),
      "orphan-matcher",
    );
  }
  return { adopted, autoRegistered, prunedPresets, orphans };
}


// ──────────────────────────────────────────────────────────────────
// Cluster B-2: one-shot migration of legacy bare-path installs
// ──────────────────────────────────────────────────────────────────

/** Sentinel file marking that the one-shot bare-path → subdir migration has
 *  completed (successfully or otherwise — see `migrateModelsToSubdirs` for
 *  why we write this even when rows fail). Mirrors the `.models-seeded`
 *  pattern used by seedModelsOnce. */
const SENTINEL_DEFAULT_PATH = join(USER_DATA_DIR, ".models-namespaced");
let _sentinelPathOverride: string | null = null;

/** Test-only: override the sentinel-file path so tests don't pollute the
 *  real `~/.bonobo-terminal/` directory. */
export function __setSentinelPathForTest(path: string | null): void {
  _sentinelPathOverride = path;
}

function currentSentinelPath(): string {
  return _sentinelPathOverride ?? SENTINEL_DEFAULT_PATH;
}

/** Parallel-invocation guard. Promise-sharing so a second concurrent caller
 *  awaits the same in-flight run instead of kicking off a duplicate. */
let _migrationInflight: Promise<MigrationResult> | null = null;

/** Test-only: reset both the sentinel-override and the in-flight guard. Called
 *  in `beforeEach`/`afterEach` to isolate tests from one another. */
export function _resetMigrationStateForTests(): void {
  _migrationInflight = null;
}

export interface MigrationResult {
  migrated: number;
  skipped: number;
  failed: number;
  alreadyMigrated: number;
}

/** Move a single file from `from` → `to`. Uses `rename` first; falls back to
 *  `copyFile` + `unlink` on EXDEV (cross-device — rename can't span mounts).
 *  Mirrors the same pattern used in `finalizeBundle`. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EXDEV") {
      await copyFile(from, to);
      await unlink(from);
    } else {
      throw err;
    }
  }
}

/** Best-effort rollback for a list of (newPath → oldPath) moves that
 *  already landed before we hit a failure. Any rollback error is logged but
 *  swallowed — we're already in an error path, and partial rollback is better
 *  than none. */
async function rollbackMoves(moves: Array<{ from: string; to: string }>): Promise<void> {
  for (const m of moves.slice().reverse()) {
    try {
      await moveFile(m.to, m.from); // move it BACK
    } catch (err) {
      log.warn(`[models-migrate] rollback failed for ${m.to} → ${m.from}: ${String(err)}`);
    }
  }
}

/** Rewrite a single preset's paths in hf-presets.json if it matches the
 *  `oldModelPath`. Preset list is a read-modify-write (same pattern as the
 *  existing `upsertHFPreset` / `deleteInstalled` in this file). */
function rewritePresetPaths(
  oldModelPath: string,
  newModelPath: string,
  oldMmprojPath: string | null,
  newMmprojPath: string | null,
): boolean {
  const presetsPath = currentHFPresetsPath();
  const all = loadJson<HFPreset[]>(presetsPath, []);
  let changed = false;
  for (const p of all) {
    if (p.modelPath === oldModelPath) {
      p.modelPath = newModelPath;
      changed = true;
    }
    if (oldMmprojPath && p.mmproj === oldMmprojPath && newMmprojPath) {
      p.mmproj = newMmprojPath;
      changed = true;
    }
  }
  if (changed) {
    saveJson(presetsPath, all);
    reloadHFPresets();
  }
  return changed;
}

/** One-shot boot-time migration: move every pre-B-1 `installed_models` row's
 *  files into a `MODELS_DIR/<owner>_<repo>/` subdirectory, rewrite the row's
 *  `model_path` / `mmproj_path` / `split_parts`, and rewrite the matching
 *  preset entry in hf-presets.json.
 *
 *  Guarded by a sentinel file so it only runs once across all boots. The
 *  sentinel is written even if individual rows fail — re-running the
 *  migration every boot on a persistently-broken row would be noisy and
 *  would never fix the underlying cause.
 *
 *  Per-row atomic: each row's moves + DB write + preset write happen inside
 *  a try/catch. On failure, files already moved for THAT row are rolled
 *  back and the DB row stays untouched. Other rows proceed independently.
 *
 *  Parallel-invocation safe: concurrent callers share the same in-flight
 *  promise. Post-sentinel, a call is a pure no-op (no DB query). */
export function migrateModelsToSubdirs(): Promise<MigrationResult> {
  if (_migrationInflight) return _migrationInflight;
  const p = (async (): Promise<MigrationResult> => {
    const sentinelPath = currentSentinelPath();
    if (existsSync(sentinelPath)) {
      return { migrated: 0, skipped: 0, failed: 0, alreadyMigrated: 0 };
    }

    const modelsDir = _scanModelsDirOverride ?? getModelsDir();
    const rows = storeListInstalled();

    let migrated = 0;
    let skipped = 0;
    let failed = 0;
    let alreadyMigrated = 0;

    for (const row of rows) {
      // Determine migration bucket based on the row's current modelPath.
      const parent = dirname(row.modelPath);
      const underModelsDirTop = parent === modelsDir;
      const underNestedSubdir =
        row.modelPath.startsWith(modelsDir + sep) && !underModelsDirTop;

      if (underNestedSubdir) {
        // Already sitting in MODELS_DIR/<subdir>/…
        alreadyMigrated++;
        continue;
      }
      if (!underModelsDirTop) {
        // Row is pointing somewhere else entirely — don't touch it.
        log.warn(
          `[models-migrate] skipping ${row.repoId}/${row.filename} — modelPath ${row.modelPath} is not under MODELS_DIR ${modelsDir}`,
        );
        skipped++;
        continue;
      }

      // Compute the target layout.
      let ownerSlug: string;
      try {
        ownerSlug = repoIdToSlug(row.repoId);
      } catch (err) {
        log.warn(
          `[models-migrate] skipping ${row.repoId}/${row.filename} — repoId slug failed: ${String(err)}`,
        );
        skipped++;
        continue;
      }
      const targetDir = join(modelsDir, ownerSlug);
      const newModelPath = join(targetDir, basename(row.modelPath));
      const newMmprojPath = row.mmprojPath
        ? join(targetDir, basename(row.mmprojPath))
        : null;
      const newSplitParts = row.splitParts
        ? row.splitParts.map((sp) => join(targetDir, basename(sp)))
        : null;

      // Build the file-move plan. Primary first, then mmproj, then split
      // parts. Legacy rows (pre-dedup) may have the primary path in
      // splitParts; the `from === row.modelPath` guard below de-dupes them
      // so we don't try to move the primary twice. New rows have splitParts
      // that exclude the primary, so the guard is a no-op for them.
      const moves: Array<{ from: string; to: string }> = [];
      moves.push({ from: row.modelPath, to: newModelPath });
      if (row.mmprojPath && newMmprojPath) {
        moves.push({ from: row.mmprojPath, to: newMmprojPath });
      }
      if (row.splitParts && newSplitParts) {
        for (let i = 0; i < row.splitParts.length; i++) {
          const from = row.splitParts[i];
          const to = newSplitParts[i];
          if (from === row.modelPath) continue; // already scheduled as primary
          moves.push({ from, to });
        }
      }

      const completed: Array<{ from: string; to: string }> = [];
      try {
        await mkdir(targetDir, { recursive: true });
        for (const m of moves) {
          await moveFile(m.from, m.to);
          completed.push(m);
        }

        // DB update: rewrite paths, preserve all other columns.
        upsertInstalledModel({
          ...row,
          modelPath: newModelPath,
          mmprojPath: newMmprojPath,
          splitParts: newSplitParts,
        });

        // Preset update — tolerate missing match (a row could pre-date the
        // preset system or have had its preset pruned manually).
        try {
          rewritePresetPaths(
            row.modelPath,
            newModelPath,
            row.mmprojPath,
            newMmprojPath,
          );
        } catch (err) {
          log.warn(
            `[models-migrate] preset rewrite failed for ${row.repoId}/${row.filename}: ${String(err)}`,
          );
        }

        log.info(
          `[models-migrate] migrated ${row.repoId} — files moved to ${targetDir}/`,
        );
        migrated++;
      } catch (err) {
        log.warn(
          `[models-migrate] failed to migrate ${row.repoId}/${row.filename}: ${String(err)}`,
        );
        await rollbackMoves(completed);
        failed++;
      }
    }

    // Always write the sentinel. Even if every row failed, we don't want to
    // rechew them on every boot — operator intervention is required anyway.
    try {
      await mkdir(dirname(sentinelPath), { recursive: true });
      await writeFile(
        sentinelPath,
        JSON.stringify({ migratedAt: Date.now(), migrated, skipped, failed, alreadyMigrated }),
        "utf-8",
      );
    } catch (err) {
      log.warn(`[models-migrate] failed to write sentinel ${sentinelPath}: ${String(err)}`);
    }

    return { migrated, skipped, failed, alreadyMigrated };
  })();
  _migrationInflight = p;
  return p;
}
