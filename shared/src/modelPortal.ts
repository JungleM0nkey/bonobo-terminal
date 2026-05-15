/**
 * Egress schemas — shapes the Bonobo server returns to the frontend for
 * every modelPortal endpoint (per Appendix A of
 * docs/archive/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md).
 *
 * Source of truth for each schema is annotated per-definition. The egress
 * schemas are deliberately a projection — the server may have more
 * information internally, but the frontend only sees what's declared here.
 *
 * Every schema exports both the Zod schema (`FooSchema`) and the inferred
 * TypeScript type (`Foo`), so consumers can pick whichever ergonomic they
 * need without losing the runtime check.
 */

import { z } from "zod";

// ──────────────────────────────────────────────────────────────────
// Primitive building blocks reused across egress shapes
// ──────────────────────────────────────────────────────────────────

/**
 * HuggingFace's "gated" field. A repo is either fully public (false),
 * auto-gated (accept license → access granted automatically) or manually
 * gated (author must approve each request).
 */
export const GatedSchema = z.union([
  z.literal(false),
  z.literal("auto"),
  z.literal("manual"),
]);
export type Gated = z.infer<typeof GatedSchema>;

/** One GGUF-shaped sibling entry on a repo. HF uses `rfilename` as the canonical name. */
export const SiblingSchema = z.object({
  rfilename: z.string(),
  size: z.number().optional(),
});
export type Sibling = z.infer<typeof SiblingSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/search
// ──────────────────────────────────────────────────────────────────

/**
 * One row returned by `GET /api/models/search`.
 * Server-side source: server/src/types/modelPortal.ts:HFSearchResult
 * Built by: server/src/services/modelPortal.ts:searchModels
 */
export const HFSearchResultSchema = z.object({
  id: z.string(), // "owner/repo"
  author: z.string(),
  downloads: z.number(),
  likes: z.number(),
  tags: z.array(z.string()),
  lastModified: z.string(), // ISO
  gated: GatedSchema,
  siblings: z.array(SiblingSchema),
});
export type HFSearchResult = z.infer<typeof HFSearchResultSchema>;

export const HFSearchResponseSchema = z.array(HFSearchResultSchema);
export type HFSearchResponse = z.infer<typeof HFSearchResponseSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/author/:author
// ──────────────────────────────────────────────────────────────────

/**
 * Author avatar + metadata. Backend tries HF's `/api/organizations/:name`
 * first, falls back to `/api/users/:name`, and returns whichever resolved
 * (or `{avatarUrl: null, type: "unknown"}` if neither). The URL is already
 * host-prefixed — relative `/avatars/<hash>.svg` results from HF are
 * normalized to absolute CDN-equivalent URLs before egress.
 */
export const AuthorAvatarSchema = z.object({
  avatarUrl: z.string().nullable(),
  type: z.enum(["org", "user", "unknown"]),
  fullname: z.string().nullable().optional(),
});
export type AuthorAvatar = z.infer<typeof AuthorAvatarSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/repo/:owner/:repo
// ──────────────────────────────────────────────────────────────────

/**
 * Canonical repo-detail shape.
 *
 * Consolidates the server's `RepoInfo` (extends HFSearchResult with `sha`)
 * and the frontend-side `RepoDetail` (HFSearchResult + optional `description`)
 * into one shared surface. Both fields are included as optional on the
 * frontend side historically; since the server always emits `sha`, we keep
 * it required here. `description` stays optional — only the frontend's
 * inline interface declared it, and the backend currently doesn't set it.
 *
 * Server source: server/src/services/modelPortal.ts:RepoInfo (line ~534)
 * Frontend source: src/services/modelPortalApi.ts:RepoDetail (line ~58)
 * Drift noted for commit message: frontend `RepoDetail` lacks `sha`; backend
 * never populates `description`. Harmonized here — server wins on `sha`,
 * frontend wins on `description`.
 */
export const RepoDetailSchema = HFSearchResultSchema.extend({
  sha: z.string(),
  description: z.string().optional(),
});
export type RepoDetail = z.infer<typeof RepoDetailSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/repo/:owner/:repo/readme
// ──────────────────────────────────────────────────────────────────

/**
 * Full HuggingFace model-card markdown for the repo. `content` is `null`
 * when HF has no README.md at all (404). Backend strips YAML frontmatter
 * and rewrites relative image URLs to absolute HF resolve URLs before
 * returning, so the frontend can pass the string straight to Streamdown.
 */
export const RepoReadmeSchema = z.object({
  repoId: z.string(),
  content: z.string().nullable(),
});
export type RepoReadme = z.infer<typeof RepoReadmeSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/repo/:owner/:repo/tree
// ──────────────────────────────────────────────────────────────────

/**
 * One file entry in the repo tree. Post-Cluster-0 both sides agree on the
 * `rfilename` name — the server used to emit `path`, the frontend always
 * read `rfilename`, and the service layer now normalizes HF's `path` on
 * ingest.
 *
 * Frontend source: src/services/modelPortalApi.ts:RepoTreeFile
 * Server source:   server/src/services/modelPortal.ts:TreeEntry
 */
export const RepoTreeLfsSchema = z.object({
  sha256: z.string(),
  size: z.number(),
  pointerSize: z.number().optional(),
});
export type RepoTreeLfs = z.infer<typeof RepoTreeLfsSchema>;

export const RepoTreeFileSchema = z.object({
  rfilename: z.string(),
  size: z.number(),
  lfs: RepoTreeLfsSchema.optional(),
  // Server includes `oid` (HF's git blob oid); kept optional so either direction
  // — future frontend consumer or legacy payloads without it — parses cleanly.
  oid: z.string().optional(),
});
export type RepoTreeFile = z.infer<typeof RepoTreeFileSchema>;

export const RepoTreeResponseSchema = z.array(RepoTreeFileSchema);
export type RepoTreeResponse = z.infer<typeof RepoTreeResponseSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/inspect
// ──────────────────────────────────────────────────────────────────

/**
 * Structural metadata extracted from a GGUF file header.
 * Server source: server/src/types/modelPortal.ts:GGUFMetadata
 */
export const GGUFMetadataSchema = z.object({
  architecture: z.string(), // "llama", "qwen2", "gemma3", "unknown"
  contextLength: z.number(),
  parameterCount: z.number().nullable(),
  chatTemplate: z.string().nullable(),
  quantization: z.string(), // "Q4_K_M", "IQ3_XXS", ...
  hasVision: z.boolean(),
});
export type GGUFMetadata = z.infer<typeof GGUFMetadataSchema>;

/**
 * Auto-generated preset shape (HF models become launch-able by way of a
 * `ModelPreset`-compatible subset persisted to hf-presets.json).
 * Server source: server/src/types/modelPortal.ts:HFPreset
 */
export const HFPresetSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  modelPath: z.string(),
  contextSize: z.number(),
  flashAttention: z.boolean(),
  jinja: z.boolean(),
  noContextShift: z.boolean(),
  gpuLayers: z.number().optional(),
  batchSize: z.number().optional(),
  ubatchSize: z.number().optional(),
  cacheTypeK: z.string().optional(),
  cacheTypeV: z.string().optional(),
  threads: z.number().optional(),
  nativeToolCalling: z.boolean().optional(),
  thinkingBudget: z.number().optional(),
  temperature: z.number().optional(),
  topP: z.number().optional(),
  topK: z.number().optional(),
  minP: z.number().optional(),
  repeatPenalty: z.number().optional(),
  reasoningFormat: z.string().optional(),
  mmproj: z.string().optional(),
  vision: z.boolean().optional(),
});
export type HFPreset = z.infer<typeof HFPresetSchema>;

/**
 * Response body for `GET /api/models/inspect?repoId=&filename=`.
 * Frontend source: src/services/modelPortalApi.ts:InspectResponse
 */
export const InspectResponseSchema = z.object({
  repoId: z.string(),
  filename: z.string(),
  metadata: GGUFMetadataSchema,
  suggestedPreset: HFPresetSchema,
  mmprojCandidates: z.array(z.string()),
});
export type InspectResponse = z.infer<typeof InspectResponseSchema>;

// ──────────────────────────────────────────────────────────────────
// POST /api/models/download + POST /api/models/update responses
// ──────────────────────────────────────────────────────────────────

/**
 * Response body for `POST /api/models/download` (and `/update`, which reuses
 * the shape per Appendix A #11).
 * Server source: server/src/services/modelPortal.ts:StartModelDownloadResult
 * Frontend source: src/services/modelPortalApi.ts:StartDownloadResponse
 */
export const StartDownloadResponseSchema = z.object({
  bundleId: z.string(),
  downloadIds: z.array(z.string()).optional(),
  // Backend flips this when a vision sibling is present but the caller didn't
  // pre-commit to includeMmproj — the UI then re-issues with an explicit choice.
  mmprojPrompt: z.boolean().optional(),
});
export type StartDownloadResponse = z.infer<typeof StartDownloadResponseSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/installed
// ──────────────────────────────────────────────────────────────────

/**
 * One row in the installed_models SQLite table, projected onto the portal API.
 * Server source: server/src/types/modelPortal.ts:InstalledModel
 */
export const InstalledModelSchema = z.object({
  repoId: z.string(),
  filename: z.string(),
  commitSha: z.string(),
  blobSha256: z.string(),
  sizeBytes: z.number(),
  modelPath: z.string(),
  mmprojPath: z.string().nullable(),
  splitParts: z.array(z.string()).nullable(),
  ggufMetadata: GGUFMetadataSchema,
  presetId: z.string(),
  installedAt: z.number(),
  lastCheckedAt: z.number().nullable(),
});
export type InstalledModel = z.infer<typeof InstalledModelSchema>;

export const InstalledModelListSchema = z.array(InstalledModelSchema);
export type InstalledModelList = z.infer<typeof InstalledModelListSchema>;

// ──────────────────────────────────────────────────────────────────
// POST /api/models/scan
// ──────────────────────────────────────────────────────────────────

/**
 * Summary returned by `POST /api/models/scan`.
 * Server source: server/src/services/modelPortal.ts:ScanResult
 *
 *   adopted         — existing preset, no DB row → row added
 *   autoRegistered  — no preset, bare GGUF on disk → preset+row minted
 *   prunedPresets   — preset's modelPath missing on disk → preset+row removed
 *   orphans         — residual files that couldn't be auto-registered
 *                     (should normally be []; surfaced for ops debugging)
 */
export const ScanResponseSchema = z.object({
  adopted: z.number(),
  autoRegistered: z.number(),
  prunedPresets: z.number(),
  orphans: z.array(z.string()),
});
export type ScanResponse = z.infer<typeof ScanResponseSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/updates + POST /api/models/updates/check
// ──────────────────────────────────────────────────────────────────

/**
 * Per-installed-model update summary.
 * Server source: server/src/types/modelPortal.ts:UpdateStatus
 */
export const UpdateStatusSchema = z.object({
  repoId: z.string(),
  filename: z.string(),
  currentCommitSha: z.string(),
  currentBlobSha256: z.string(),
  latestCommitSha: z.string(),
  latestBlobSha256: z.string(),
  hasUpdate: z.boolean(),
  sizeDelta: z.number().nullable(),
});
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>;

export const UpdateStatusListSchema = z.array(UpdateStatusSchema);
export type UpdateStatusList = z.infer<typeof UpdateStatusListSchema>;

// ──────────────────────────────────────────────────────────────────
// GET /api/models/hf-token/status
// ──────────────────────────────────────────────────────────────────

/**
 * Post-Cluster-0 canonical shape for `GET /api/models/hf-token/status`.
 *   configured — token present in env
 *   valid      — whoami-v2 succeeded (null if not yet checked — e.g. no token set)
 *   username   — from whoami-v2 when valid; null otherwise
 *
 * Frontend source: src/services/modelPortalApi.ts:TokenStatus
 * Server source:   server/src/routes/models.ts (inline response shape lines ~407-424)
 */
export const TokenStatusSchema = z.object({
  configured: z.boolean(),
  valid: z.boolean().nullable(),
  username: z.string().nullable(),
});
export type TokenStatus = z.infer<typeof TokenStatusSchema>;

// ──────────────────────────────────────────────────────────────────
// Request bodies (client → server)
// ──────────────────────────────────────────────────────────────────

/**
 * Body for `POST /api/models/download`.
 * Frontend source: src/services/modelPortalApi.ts:StartDownloadInput
 * Server source:   server/src/routes/models.ts (inline body destructure ~line 244)
 */
export const DownloadRequestSchema = z.object({
  repoId: z.string(),
  filename: z.string(),
  commitSha: z.string().optional(),
  includeMmproj: z.boolean().optional(),
});
export type DownloadRequest = z.infer<typeof DownloadRequestSchema>;

/**
 * Body for `POST /api/models/update`. Same shape as the download request
 * — the frontend calls `apiStartDownload({...})` against /update too.
 */
export const UpdateRequestSchema = DownloadRequestSchema;
export type UpdateRequest = z.infer<typeof UpdateRequestSchema>;

/**
 * Body for `PUT /api/models/hf-token`.
 * Server source: server/src/routes/models.ts (inline body destructure ~line 435)
 */
export const HFTokenSetRequestSchema = z.object({
  token: z.string().min(1),
});
export type HFTokenSetRequest = z.infer<typeof HFTokenSetRequestSchema>;

// ──────────────────────────────────────────────────────────────────
// Live download progress (SSE frames) — defined for future wiring per
// roadmap cluster C notes. Not currently parsed at runtime.
// ──────────────────────────────────────────────────────────────────

/**
 * One SSE `data:` frame emitted from `GET /api/models/download/:id/progress`.
 * Server source: server/src/types/modelPortal.ts:DownloadProgress
 */
export const DownloadProgressSchema = z.object({
  bundleId: z.string(),
  downloadId: z.string(),
  filename: z.string(),
  downloaded: z.number(),
  total: z.number(),
  speed: z.number(), // bytes/sec
  percent: z.number(),
  status: z.enum(["downloading", "verifying", "complete", "error", "paused"]),
  partIndex: z.number().optional(),
  totalParts: z.number().optional(),
  error: z.string().optional(),
});
export type DownloadProgress = z.infer<typeof DownloadProgressSchema>;

// ──────────────────────────────────────────────────────────────────
// Token hint — cross-cutting response header metadata
// ──────────────────────────────────────────────────────────────────

/**
 * Hint surfaced via the `X-Portal-Needs-Token` response header. Not a JSON
 * body shape, but both workspaces need a shared type for it — the frontend
 * reads the header in `withHint`, the backend writes it in `respondError`.
 * Server source: server/src/types/modelPortal.ts:TokenHint
 */
export const TokenHintSchema = z.enum(["needs-token", "gated", "ratelimit"]);
export type TokenHint = z.infer<typeof TokenHintSchema>;

