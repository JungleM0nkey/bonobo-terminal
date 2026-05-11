import { useCallback, useEffect, useRef } from "react";
import { useDownloadStore } from "../../stores/downloadStore.js";
import * as dlService from "../../services/downloadService";

export function useDownloads() {
  const downloads = useDownloadStore((s) => s.downloads);
  const addDownload = useDownloadStore((s) => s.addDownload);
  const updateDownload = useDownloadStore((s) => s.updateDownload);
  const removeDownload = useDownloadStore((s) => s.removeDownload);
  const clearDownloads = useDownloadStore((s) => s.clearDownloads);

  // Track active SSE controllers so we can clean up
  const sseControllers = useRef(new Map<string, AbortController>());

  // Fetch current downloads on mount
  useEffect(() => {
    dlService.fetchDownloads().then((items) => {
      for (const item of items) {
        addDownload(item);
        if (item.status === "downloading" || item.status === "queued") {
          connectSSE(item.id);
        }
      }
    }).catch(() => {});

    return () => {
      // Abort all SSE connections on unmount
      for (const ctrl of sseControllers.current.values()) {
        ctrl.abort();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectSSE = useCallback(
    (id: string) => {
      // Don't double-connect
      if (sseControllers.current.has(id)) return;

      const ctrl = dlService.streamProgress(id, {
        onProgress: (update) => updateDownload(id, update),
        onComplete: (path) => {
          updateDownload(id, { status: "complete", percent: 100, speed: 0, path });
          sseControllers.current.delete(id);
        },
        onError: (error) => {
          updateDownload(id, { status: "error", error, speed: 0 });
          sseControllers.current.delete(id);
        },
      });
      sseControllers.current.set(id, ctrl);
    },
    [updateDownload]
  );

  const start = useCallback(
    async (url: string, filename?: string) => {
      const item = await dlService.startDownload(url, filename);
      addDownload(item);
      connectSSE(item.id);
      return item;
    },
    [addDownload, connectSSE]
  );

  const pause = useCallback(
    async (id: string) => {
      try {
        await dlService.pauseDownload(id);
        updateDownload(id, { status: "paused", speed: 0 });
        const ctrl = sseControllers.current.get(id);
        if (ctrl) {
          ctrl.abort();
          sseControllers.current.delete(id);
        }
      } catch (e) { console.debug("[useDownloads] download action failed:", e); }
    },
    [updateDownload]
  );

  const resume = useCallback(
    async (id: string) => {
      try {
        await dlService.resumeDownload(id);
        updateDownload(id, { status: "queued" });
        connectSSE(id);
      } catch (e) { console.debug("[useDownloads] download action failed:", e); }
    },
    [updateDownload, connectSSE]
  );

  const cancel = useCallback(
    async (id: string) => {
      try {
        await dlService.cancelDownload(id);
        removeDownload(id);
        const ctrl = sseControllers.current.get(id);
        if (ctrl) {
          ctrl.abort();
          sseControllers.current.delete(id);
        }
      } catch (e) { console.debug("[useDownloads] download action failed:", e); }
    },
    [removeDownload]
  );

  const deleteFile = useCallback(
    async (id: string) => {
      try {
        await dlService.deleteDownloadFile(id);
        removeDownload(id);
      } catch (e) {
        console.debug("[useDownloads] delete file failed:", e);
        throw e;
      }
    },
    [removeDownload]
  );

  const cancelAll = useCallback(async () => {
    try {
      // Abort all SSE connections
      for (const ctrl of sseControllers.current.values()) {
        ctrl.abort();
      }
      sseControllers.current.clear();
      await dlService.cancelAllDownloads();
      clearDownloads();
    } catch (e) { console.debug("[useDownloads] cancel all failed:", e); }
  }, [clearDownloads]);

  return {
    downloads: Array.from(downloads.values()),
    start,
    pause,
    resume,
    cancel,
    cancelAll,
    deleteFile,
  };
}
