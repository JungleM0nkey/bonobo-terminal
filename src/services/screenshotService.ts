/**
 * Screenshot service — captures any DOM element as a PNG, saves it
 * server-side, and (best-effort) copies it to the user's clipboard.
 *
 * Tuned for speed: passes `pixelRatio: 1` (skips Retina upscaling) and
 * `skipFonts: true` (skips the @font-face inlining step in html-to-image,
 * which is the single biggest pre-render cost). The captured image uses
 * system fallback fonts inside the PNG — visually acceptable for chat
 * captures and PR attachments.
 *
 * Clipboard behaviour is reported via the returned `clipboard` field
 * rather than via throws — insecure-context dev URLs and stricter browser
 * permission models can degrade the clipboard step independently of the
 * server save. The function only throws when the screenshot itself
 * failed (toBlob threw or the server POST returned non-2xx).
 */
import { toBlob } from "html-to-image";
import { apiFetch, fetchJsonValidated } from "./api";
import { ScreenshotListSchema, DeleteAllScreenshotsSchema } from "@bonobo/shared-schemas";
import type { ScreenshotEntry } from "@bonobo/ui";

export type { ScreenshotEntry } from "@bonobo/ui";

export type ClipboardStatus = "copied" | "skipped" | "failed";

export interface CaptureResult {
  entry: ScreenshotEntry;
  clipboard: ClipboardStatus;
}

function getScreenshotOptions() {
  const computedStyle = getComputedStyle(document.documentElement);
  const backgroundColor =
    computedStyle.getPropertyValue("--bonobo-color-body").trim() || "#1a1b1e";

  const filter = (node: HTMLElement) => {
    if (node.dataset?.screenshotHide !== undefined) return false;
    return true;
  };

  return {
    backgroundColor,
    filter,
    // Speed tuning — see file header.
    pixelRatio: 1,
    skipFonts: true,
  };
}

/** Capture the element as PNG, save to server, and (best-effort) copy
 *  to clipboard. The screenshot itself failing throws; clipboard issues
 *  surface via the returned `clipboard` field. */
export async function captureScreenshot(
  element: HTMLElement,
  convTitle?: string,
): Promise<CaptureResult> {
  const opts = getScreenshotOptions();

  // Async Clipboard API only exists on secure contexts (HTTPS / localhost).
  // On http://<lan-ip> dev URLs `navigator.clipboard` is undefined.
  const clipboardAvailable =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined";

  // Pass the toBlob promise directly to ClipboardItem to preserve the user
  // gesture activation — if we await toBlob first, Chromium will reject the
  // clipboard.write() with NotAllowedError due to expired transient activation.
  const blobPromise = toBlob(element, opts).then((blob) => {
    if (!blob) throw new Error("Failed to generate screenshot");
    return blob;
  });

  // Start clipboard write immediately (when available) to preserve user activation.
  const clipboardPromise = clipboardAvailable
    ? navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })])
    : null;

  // Always await the blob and upload to server — the durable side effect.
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

  const entry = (await res.json()) as ScreenshotEntry;

  // Resolve clipboard status. Never throws — callers decide UX wording
  // from the returned status.
  let clipboardStatus: ClipboardStatus = "skipped";
  if (clipboardPromise) {
    try {
      await clipboardPromise;
      clipboardStatus = "copied";
    } catch {
      clipboardStatus = "failed";
    }
  }

  return { entry, clipboard: clipboardStatus };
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
