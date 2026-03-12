export type DownloadStatus = "queued" | "downloading" | "paused" | "complete" | "error";

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  status: DownloadStatus;
  downloaded: number;   // bytes
  total: number;        // bytes
  speed: number;        // bytes/sec
  percent: number;      // 0-100
  error?: string;
  path?: string;        // final file path on completion
}
