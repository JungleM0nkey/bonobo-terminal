/**
 * Screenshot service — captures the chat messages area as a PNG image.
 * Always saves server-side and copies to clipboard.
 */
import { toBlob } from "html-to-image";
import { apiFetch } from "./api";

export interface ScreenshotEntry {
  id: string;
  filename: string;
  path: string;
  size: number;
  createdAt: number;
}

function getScreenshotOptions() {
  const computedStyle = getComputedStyle(document.documentElement);
  const backgroundColor =
    computedStyle.getPropertyValue("--mantine-color-body").trim() || "#1a1b1e";

  const filter = (node: HTMLElement) => {
    if (node.dataset?.screenshotHide !== undefined) return false;
    return true;
  };

  return { backgroundColor, filter };
}

/** Capture the element as PNG, save to server, and copy to clipboard. */
export async function captureScreenshot(
  element: HTMLElement,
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
  const res = await apiFetch("/api/screenshots");
  if (!res.ok) return [];
  return (await res.json()) as ScreenshotEntry[];
}

/** Delete a screenshot. */
export async function deleteScreenshot(id: string): Promise<void> {
  await apiFetch(`/api/screenshots/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** Delete all screenshots. Returns the count deleted. */
export async function deleteAllScreenshots(): Promise<number> {
  const res = await apiFetch("/api/screenshots", { method: "DELETE" });
  if (!res.ok) return 0;
  const data = (await res.json()) as { deleted: number };
  return data.deleted;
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
