import type { MediaDownloadClient } from "../../../capabilities/contracts.js";
import { providerFetch } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 10_000;
const HISTORY_TIMEOUT_MS = 5_000;

interface AddResp {
  status?: string;
  msg?: string;
}

interface HistoryEntry {
  url: string;
  status?: string;
  filename?: string;
  error?: string;
}

interface HistoryResp {
  queue?: HistoryEntry[];
  done?: HistoryEntry[];
}

/**
 * MeTube REST client. Note the protocol quirk: MeTube doesn't return a job
 * id when you POST /add — it identifies entries by the URL alone. So we use
 * the URL as the jobId and look it up in /history's queue/done arrays.
 *
 * Maps MeTube's status strings to the MediaDownloadClient contract:
 *   "finished"     → "completed"
 *   "error"        → "failed"
 *   "downloading"  → "downloading"
 *   not in history → "pending"
 */
export function metubeMediaDownloadClient(handle: ServiceHandle): MediaDownloadClient {
  return {
    async submit(url, options) {
      const body = {
        url,
        quality: options?.quality ?? "best",
        format: options?.format ?? "any",
        folder: "",
        custom_name_prefix: "",
        playlist_strict_mode: false,
        playlist_item_limit: 0,
        auto_start: true,
      };
      const resp = await providerFetch<AddResp>(
        handle,
        "/add",
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      if (resp.status !== "ok") {
        throw new Error(`MeTube rejected: ${resp.msg ?? "unknown"}`);
      }
      return { jobId: url };
    },

    async getJob(jobId) {
      const resp = await providerFetch<HistoryResp>(
        handle,
        "/history",
        { method: "GET" },
        { timeoutMs: HISTORY_TIMEOUT_MS },
      );
      const entry =
        resp.queue?.find((e) => e.url === jobId) ??
        resp.done?.find((e) => e.url === jobId);
      if (!entry) return { id: jobId, status: "pending" };
      const status =
        entry.status === "finished"
          ? "completed"
          : entry.status === "error"
            ? "failed"
            : "downloading";
      return {
        id: jobId,
        status,
        filename: entry.filename,
        error: entry.error,
      };
    },
  };
}
