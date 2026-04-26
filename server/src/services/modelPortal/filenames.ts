/**
 * Pure filename, repoId, and URL-component helpers. No I/O, no state.
 *
 * These are the boundary guards that keep HF-supplied strings (`rfilename`,
 * `repoId`, `commitSha`/`rev`) from flowing into filesystem paths or URL
 * paths without sanitisation.
 */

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
