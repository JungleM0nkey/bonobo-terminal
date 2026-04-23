/** Type definitions mirroring server/src/types/modelPortal.ts.
 *  Kept manually in sync — the monorepo doesn't share a TS graph between workspaces. */

/**
 * A preset auto-created when an HF model is installed.
 *
 * NOTE: The HF Model Portal v2 plan specifies a different canonical shape
 * (with `name`, `provider`, `tags`, `createdAt`, etc.) that will replace
 * this during later migration tasks. Both shapes are intentionally distinct
 * until that migration is complete.
 */
export interface HFPreset {
  id: string;
  label: string;
  description: string;
  modelPath: string;
  contextSize: number;
  flashAttention: boolean;
  jinja: boolean;
  noContextShift: boolean;
  gpuLayers?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  threads?: number;
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  reasoningFormat?: string;
  /** Absolute path to a paired mmproj GGUF for vision models. */
  mmproj?: string;
  /** Convenience flag: true iff a mmproj companion is loaded. */
  vision?: boolean;
}

/** Structural metadata extracted from a GGUF file header. */
export interface GGUFMetadata {
  architecture: string;
  contextLength: number;
  parameterCount: number | null;
  chatTemplate: string | null;
  quantization: string;
  hasVision: boolean;
}

/** One row in the installed_models SQLite table. */
export interface InstalledModel {
  repoId: string;
  filename: string;
  commitSha: string;
  blobSha256: string;
  sizeBytes: number;
  modelPath: string;
  mmprojPath: string | null;
  splitParts: string[] | null;
  ggufMetadata: GGUFMetadata;
  presetId: string;
  installedAt: number;
  lastCheckedAt: number | null;
}

/** Single entry returned by HF search. */
export interface HFSearchResult {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  tags: string[];
  lastModified: string;
  gated: false | "auto" | "manual";
  siblings: { rfilename: string; size?: number }[];
}

/** Result of comparing a local install against HF latest. */
export interface UpdateStatus {
  repoId: string;
  filename: string;
  currentCommitSha: string;
  currentBlobSha256: string;
  latestCommitSha: string;
  latestBlobSha256: string;
  hasUpdate: boolean;
  sizeDelta: number | null;
}

/** Live download progress frame emitted from modelPortal via SSE. */
export interface DownloadProgress {
  bundleId: string;
  downloadId: string;
  filename: string;
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
  status: "downloading" | "verifying" | "complete" | "error" | "paused";
  partIndex?: number;
  totalParts?: number;
  error?: string;
}

/** Hint written to an HTTP response header when the frontend should
 *  open the HF token prompt. */
export type TokenHint = "needs-token" | "gated" | "ratelimit";
