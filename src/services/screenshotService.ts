/**
 * Screenshot service — captures the chat messages area as a PNG image.
 * Always saves server-side and copies to clipboard.
 */
import { toBlob } from "html-to-image";
import { apiFetch, fetchJsonValidated } from "./api";
import { ScreenshotListSchema, DeleteAllScreenshotsSchema } from "@bonobo/shared-schemas";
import type { ScreenshotEntry } from "@bonobo/ui";

export type { ScreenshotEntry } from "@bonobo/ui";

function getScreenshotOptions() {
  const computedStyle = getComputedStyle(document.documentElement);
  const backgroundColor =
    computedStyle.getPropertyValue("--bonobo-color-body").trim() || "#1a1b1e";

  const filter = (node: HTMLElement) => {
    if (node.dataset?.screenshotHide !== undefined) return false;
    return true;
  };

  return { backgroundColor, filter };
}

/** Capture the element as PNG, save to server, and copy to clipboard. */
export async function captureScreenshot(
  element: HTMLElement,
  convTitle?: string,
): Promise<ScreenshotEntry> {
  const opts = getScreenshotOptions();

  // Pass the toBlob promise directly to ClipboardItem to preserve the user
  // gesture activation — if we await toBlob first, Chromium will reject the
  // clipboard.write() with NotAllowedError due to expired transient activation.
  const blobPromise = toBlob(element, opts).then((blob) => {
    if (!blob) throw new Error("Failed to generate screenshot");
    return blob;
  });

  // Start clipboard write immediately to preserve user activation
  const clipboardPromise = navigator.clipboard.write([
    new ClipboardItem({ "image/png": blobPromise }),
  ]);

  // Also await the blob to upload to server
  const blob = await blobPromise;

  const formData = new FormData();
  formData.append("file", blob, "screenshot.png");
  if (convTitle) formData.append("convTitle", convTitle);

  const res = await apiFetch("/api/screenshots", {
    method: "POST",
    headers: {}, // Let browser set multipart Content-Type with boundary
    body: formData,
  });

  if (!res.ok) {
    throw new Error("Failed to save screenshot");
  }

  // Wait for clipboard write to finish
  await clipboardPromise;

  return (await res.json()) as ScreenshotEntry;
}

/** List all saved screenshots. */
export async function fetchScreenshots(): Promise<ScreenshotEntry[]> {
  return (await fetchJsonValidated("/api/screenshots", ScreenshotListSchema)) ?? [];
}

/** Delete a screenshot. */
export async function deleteScreenshot(id: string): Promise<void> {
  await apiFetch(`/api/screenshots/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** Delete all screenshots. Returns the count deleted. */
export async function deleteAllScreenshots(): Promise<number> {
  const data = await fetchJsonValidated("/api/screenshots", DeleteAllScreenshotsSchema, { method: "DELETE" });
  return data?.deleted ?? 0;
}

/** Fetch the thumbnail as an authenticated blob URL. */
export async function fetchThumbBlobUrl(id: string): Promise<string> {
  const res = await apiFetch(
    `/api/screenshots/${encodeURIComponent(id)}/thumb`,
  );
  if (!res.ok) return "";
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }
}

/** Export screenshots to a user-selected folder using the File System Access API. */
export async function exportScreenshotsToFolder(
  entries: ScreenshotEntry[],
  onProgress?: (current: number, total: number) => void,
): Promise<{ exported: number; errors: number }> {
  if (!window.showDirectoryPicker) {
    throw new Error("File System Access API not supported in this browser");
  }

  const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
  let exported = 0;
  let errors = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i + 1, entries.length);
    try {
      const res = await apiFetch(
        `/api/screenshots/${encodeURIComponent(entry.id)}/download`,
      );
      if (!res.ok) { errors++; continue; }
      const blob = await res.blob();
      const fileHandle = await dirHandle.getFileHandle(entry.filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      exported++;
    } catch {
      errors++;
    }
  }

  return { exported, errors };
}
