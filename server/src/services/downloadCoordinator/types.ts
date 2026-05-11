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

/**
 * Event-payload map for `DownloadCoordinator`. Keep in sync with every
 * `this.emit(...)` call site in `coordinator.ts` — drift here is what the
 * typed-overload work is meant to prevent. See F6 in
 * `2026-05-11-downloadCoordinator-followups.md`.
 *
 * Used by:
 *   - `DownloadCoordinator` typed `on` / `off` / `emit` overloads
 *   - `TerminalStateEmitter` in `awaitTerminalState.ts` (consumes the
 *     `"update"` + `"removed"` slice)
 */
export interface DownloadCoordinatorEvents {
  update: [id: string, entry: DownloadEntry];
  removed: [id: string];
  "group:update": [groupId: string, group: DownloadGroup];
  "group:complete": [groupId: string, group: DownloadGroup];
  "group:error": [groupId: string, group: DownloadGroup];
}

/** Options for compat with the legacy startDownload API. */
export interface StartDownloadOptions {
  /** Extra HTTP headers forwarded to the transport (e.g. Authorization for gated HF repos). */
  extraHeaders?: Record<string, string>;
}
