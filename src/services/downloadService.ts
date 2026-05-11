import type { DownloadItem } from "../types/downloads";
import { apiFetch, fetchJsonValidated, getAuthToken } from "./api";
import { DownloadListSchema } from "@bonobo/shared-schemas";

/** Start a new download on the backend. Returns the initial item. */
export async function startDownload(url: string, filename?: string): Promise<DownloadItem> {
  const res = await apiFetch("/api/downloads", {
    method: "POST",
    body: JSON.stringify({ url, filename }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to start download" }));
    throw new Error(err.error ?? "Failed to start download");
  }
  const data = await res.json();
  return {
    id: data.id,
    url,
    filename: data.filename,
    status: "queued",
    downloaded: 0,
    total: data.totalBytes ?? 0,
    speed: 0,
    percent: 0,
  };
}

/** Pause an active download. */
export async function pauseDownload(id: string): Promise<void> {
  await apiFetch(`/api/downloads/${id}/pause`, { method: "POST" });
}

/** Resume a paused download. */
export async function resumeDownload(id: string): Promise<void> {
  await apiFetch(`/api/downloads/${id}/resume`, { method: "POST" });
}

/** Cancel and remove a download. */
export async function cancelDownload(id: string): Promise<void> {
  await apiFetch(`/api/downloads/${id}`, { method: "DELETE" });
}

/** Delete a completed download's file from disk and remove the entry. */
export async function deleteDownloadFile(id: string): Promise<void> {
  const res = await apiFetch(`/api/downloads/${id}?file=true`, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to delete file" }));
    throw new Error(err.error ?? "Failed to delete file");
  }
}

/** Cancel and remove all downloads. */
export async function cancelAllDownloads(): Promise<void> {
  await apiFetch("/api/downloads", { method: "DELETE" });
}

/** Fetch the list of all current downloads. */
export async function fetchDownloads(): Promise<DownloadItem[]> {
  const list = await fetchJsonValidated("/api/downloads", DownloadListSchema);
  if (!list) return [];
  return list.map(mapEntry);
}

/** Open an SSE stream for a download's progress. Returns an AbortController to cancel. */
export function streamProgress(
  id: string,
  callbacks: {
    onProgress: (item: Partial<DownloadItem>) => void;
    onComplete: (path: string) => void;
    onError: (error: string) => void;
  }
): AbortController {
  const controller = new AbortController();

  const token = getAuthToken();

  fetch(`/api/downloads/${id}/progress`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok || !res.body) return;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6).trim();
          if (!data) continue;

          try {
            const parsed = JSON.parse(data);
            if (parsed.type === "complete") {
              callbacks.onComplete(parsed.path);
              controller.abort();
              return;
            }
            if (parsed.type === "error") {
              callbacks.onError(parsed.error);
              controller.abort();
              return;
            }
            if (parsed.type === "progress") {
              callbacks.onProgress({
                downloaded: parsed.downloaded,
                total: parsed.total,
                speed: parsed.speed,
                percent: parsed.percent,
                status: parsed.status,
              });
            }
          } catch (e) { console.debug("[downloadService] malformed SSE:", e); }
        }
      }
    })
    .catch(() => { /* aborted or network error */ });

  return controller;
}

/** Fetch the content of a completed file by download ID. Returns parsed JSON for JSON files, raw text for others. */
export async function fetchDumpContent(id: string): Promise<unknown> {
  const res = await apiFetch(`/api/downloads/${id}/content`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to load content" }));
    throw new Error(err.error ?? "Failed to load content");
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return res.json();
  }
  return res.text();
}

// ---------------------------------------------------------------------------

function mapEntry(e: import("@bonobo/shared-schemas").DownloadEntry): DownloadItem {
  return {
    id: e.id,
    url: e.url,
    filename: e.filename,
    status: e.status,
    downloaded: e.downloaded,
    total: e.total,
    speed: e.speed,
    percent: e.percent,
    error: e.error,
    path: e.destPath,
  };
}
