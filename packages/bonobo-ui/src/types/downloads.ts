export type DownloadStatus = "queued" | "downloading" | "paused" | "complete" | "error";

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  status: DownloadStatus;
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
  error?: string;
  path?: string;
}
