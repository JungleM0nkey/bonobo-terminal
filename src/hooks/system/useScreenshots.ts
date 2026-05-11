import { useCallback, useEffect, useRef, useState } from "react";
import type { ScreenshotEntry } from "../../services/screenshotService";
import {
  fetchScreenshots,
  deleteScreenshot,
  deleteAllScreenshots,
  fetchThumbBlobUrl,
} from "../../services/screenshotService";

export function useScreenshots() {
  const [screenshots, setScreenshots] = useState<ScreenshotEntry[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const blobUrlsRef = useRef<string[]>([]);

  const refresh = useCallback(async () => {
    try {
      const entries = await fetchScreenshots();
      setScreenshots(entries);
      setLoading(false);

      // Fetch authenticated blob URLs for each thumbnail
      const urls: Record<string, string> = {};
      await Promise.all(
        entries.map(async (e) => {
          const url = await fetchThumbBlobUrl(e.id);
          if (url) urls[e.id] = url;
        }),
      );

      // Revoke old blob URLs
      for (const old of blobUrlsRef.current) URL.revokeObjectURL(old);
      blobUrlsRef.current = Object.values(urls);

      setThumbUrls(urls);
    } catch {
      /* refresh failed */
    }
  }, []);

  useEffect(() => {
    refresh();
    return () => {
      for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    };
  }, [refresh]);

  const remove = useCallback(
    async (id: string) => {
      await deleteScreenshot(id);
      const url = thumbUrls[id];
      if (url) URL.revokeObjectURL(url);
      setScreenshots((prev) => prev.filter((s) => s.id !== id));
      setThumbUrls((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [thumbUrls],
  );

  const removeAll = useCallback(async () => {
    await deleteAllScreenshots();
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current = [];
    setScreenshots([]);
    setThumbUrls({});
  }, []);

  /** Total size of all screenshots in bytes. */
  const totalSize = screenshots.reduce((sum, s) => sum + s.size, 0);

  return { screenshots, thumbUrls, loading, refresh, remove, removeAll, totalSize };
}
