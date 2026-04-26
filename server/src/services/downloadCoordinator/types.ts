// ---------------------------------------------------------------------------
// Core domain types for DownloadCoordinator (Phase 10)
// ---------------------------------------------------------------------------

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "verifying"
  | "complete"
  | "error";

export type DownloadSource =
  | "easydl"         // managed chunked HTTP (EasyDL)
  | "fetch-stream"   // managed single-stream HTTP (Bun fetch)
  | "yt-dlp"
  | "gallery-dl"
  | "ikllama-updater";

export interface DownloadEntry {
  id: string;
  groupId: string | null;
  source: DownloadSource;
  url: string;
  filename: string;
  destPath: string;
  status: DownloadStatus;
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
  startedAt: number;
  error?: string;
  /** Per-source metadata that survives persistence. */
  meta?: Record<string, unknown>;
}

export type GroupKind =
  | "hf-model"
  | "yt-dlp-playlist"
  | "ikllama-update"
  | "ad-hoc";

export interface DownloadGroup {
  id: string;
  kind: GroupKind;
  memberIds: string[];
  status: "downloading" | "verifying" | "complete" | "error";
  startedAt: number;
  meta: Record<string, unknown>;
  error?: string;
}

export type GroupPostProcessor = (
  group: DownloadGroup,
  members: DownloadEntry[],
) => Promise<void>;

/** Options for compat with the legacy startDownload API. */
export interface StartDownloadOptions {
  /** Extra HTTP headers forwarded to the transport (e.g. Authorization for gated HF repos). */
  extraHeaders?: Record<string, string>;
}
