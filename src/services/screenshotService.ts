/**
 * Screenshot service — captures any DOM element to a PNG/JPEG blob, optionally
 * saves it server-side, and optionally writes it to the OS clipboard.
 *
 * Engine: @zumer/snapdom (replaces html-to-image as of 2026-05-12).
 * snapDOM uses the same foreignObject-SVG approach as html-to-image but with
 * a more faithful serializer (correct pseudo-elements, multi-layer gradients,
 * shadows, filters, transforms), built-in `embedFonts` that auto-detects
 * `@font-face` rules from same-origin AND cross-origin stylesheets (when
 * crossorigin="anonymous" is present on the <link>), and `useProxy` for
 * CORS-blocked images. Benchmarks: ~24× faster than html-to-image on
 * 1200×800 captures. See docs/research/screenshot_capture_2026-05-12.md.
 *
 * Driven by `CaptureOptions` (quality preset + format + sinks). User-facing
 * controls live in the /capture overlay and persist via settingsStore.
 *
 * Clipboard behaviour is reported via the returned `clipboard` field rather
 * than via throws — insecure-context dev URLs and stricter browser permission
 * models can degrade the clipboard step independently of the server save.
 * The function only throws when the screenshot itself failed (snapDOM threw
 * or a requested server POST returned non-2xx).
 */
import { snapdom } from "@zumer/snapdom";
import { apiFetch, fetchJsonValidated } from "./api";
import { ScreenshotListSchema, DeleteAllScreenshotsSchema } from "@bonobo/shared-schemas";
import type { ScreenshotEntry } from "@bonobo/ui";

export type { ScreenshotEntry } from "@bonobo/ui";

export type ClipboardStatus = "copied" | "skipped" | "failed";
export type CaptureQuality = "fast" | "balanced" | "best";
export type CaptureFormat = "png" | "jpeg";

export interface CaptureOptions {
  quality: CaptureQuality;
  format: CaptureFormat;
  saveServer: boolean;
  copyClipboard: boolean;
}

export interface CaptureResult {
  /** Server entry if `saveServer` was true and the POST succeeded. */
  entry: ScreenshotEntry | null;
  clipboard: ClipboardStatus;
  /** Whether the server save actually ran (false when `saveServer` was off). */
  savedServer: boolean;
}

/** Quality preset → snapDOM render knobs. Fast prioritises latency; Best
 *  maxes out fidelity (DPR-aware scale floor of 2, embedded fonts) at
 *  higher CPU cost. snapDOM rasterises at `scale × CSS-px`, so on HiDPI
 *  displays scale=2 still undersamples relative to physical pixels —
 *  hence `Math.max(2, devicePixelRatio)` for Best. */
function resolveRenderProfile(quality: CaptureQuality): {
  scale: number;
  embedFonts: boolean;
  jpegQuality: number;
} {
  switch (quality) {
    case "fast":
      return { scale: 1, embedFonts: false, jpegQuality: 0.7 };
    case "best": {
      const dpr =
        typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
          ? window.devicePixelRatio
          : 1;
      return { scale: Math.max(2, dpr), embedFonts: true, jpegQuality: 0.95 };
    }
    case "balanced":
    default:
      return { scale: 1, embedFonts: true, jpegQuality: 0.85 };
  }
}

function getSnapdomOptions(quality: CaptureQuality, format: CaptureFormat) {
  const computedStyle = getComputedStyle(document.documentElement);
  const backgroundColor =
    computedStyle.getPropertyValue("--bonobo-color-body").trim() || "#1a1b1e";

  const profile = resolveRenderProfile(quality);

  return {
    backgroundColor,
    scale: profile.scale,
    embedFonts: profile.embedFonts,
    // Hide (don't remove) elements carrying the screenshot-hide opt-out marker.
    // Hide keeps layout intact — important because the flash element is
    // absolute-positioned, but we apply the same exclusion to the overlay
    // card and preview outlines too. `data-screenshot-hide=""` is the
    // legacy attribute used in CaptureOverlay.tsx.
    exclude: ["[data-screenshot-hide]"],
    excludeMode: "hide" as const,
    type: format === "jpeg" ? ("jpeg" as const) : ("png" as const),
    quality: format === "jpeg" ? profile.jpegQuality : 1,
    // Show snapDOM's built-in placeholders for any image whose data-URL inline
    // step fails (CORS, 404, etc.). Same defense the previous html-to-image
    // imagePlaceholder option provided — without this, image fetch failures
    // would leave broken <img> elements in the cloned tree.
    placeholders: true,
    fallbackURL:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  };
}

/** Capture the element to a blob, then route to the requested sinks
 *  (server save and/or clipboard). Throws if the capture fails or if a
 *  requested server POST returns non-2xx. Clipboard issues surface via
 *  the returned `clipboard` field rather than throws. */
export async function captureScreenshot(
  element: HTMLElement,
  options: CaptureOptions,
  convTitle?: string,
): Promise<CaptureResult> {
  const snapOpts = getSnapdomOptions(options.quality, options.format);
  const mime = options.format === "jpeg" ? "image/jpeg" : "image/png";

  // Async Clipboard API only exists on secure contexts (HTTPS / localhost).
  // On http://<lan-ip> dev URLs `navigator.clipboard` is undefined.
  // Note: JPEG isn't universally supported by ClipboardItem — some browsers
  // only accept PNG. We still try; failure is reported as "failed" status.
  const clipboardAvailable =
    options.copyClipboard &&
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined";

  // Pass the blob promise directly to ClipboardItem to preserve user-gesture
  // activation (awaiting first expires the transient activation in Chromium).
  const t0 = performance.now();
  const blobPromise = snapdom(element, snapOpts).then((res) =>
    res.toBlob({ type: snapOpts.type, quality: snapOpts.quality }),
  );

  // Start clipboard write immediately (when available) to preserve user activation.
  const clipboardPromise = clipboardAvailable
    ? navigator.clipboard.write([new ClipboardItem({ [mime]: blobPromise })])
    : null;

  let blob: Blob;
  try {
    blob = await blobPromise;
  } catch (err) {
    const e = err as { name?: string; message?: string };
    console.error("[capture] snapdom failed", {
      ms: Math.round(performance.now() - t0),
      name: e?.name,
      message: e?.message,
      element: element.tagName,
      quality: options.quality,
      format: options.format,
      err,
    });
    throw new Error(`snapdom: ${e?.name ?? "Error"}${e?.message ? ` — ${e.message}` : ""}`);
  }
  console.info("[capture] snapdom ok", {
    ms: Math.round(performance.now() - t0),
    bytes: blob.size,
    type: blob.type,
    quality: options.quality,
    format: options.format,
  });

  let entry: ScreenshotEntry | null = null;
  if (options.saveServer) {
    const ext = options.format === "jpeg" ? "jpg" : "png";
    const formData = new FormData();
    formData.append("file", blob, `screenshot.${ext}`);
    if (convTitle) formData.append("convTitle", convTitle);

    const tPost = performance.now();
    const res = await apiFetch("/api/screenshots", {
      method: "POST",
      headers: {}, // Let browser set multipart Content-Type with boundary
      body: formData,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "<unreadable>");
      console.error("[capture] POST /api/screenshots failed", {
        ms: Math.round(performance.now() - tPost),
        status: res.status,
        body: body.slice(0, 500),
      });
      throw new Error(`POST /api/screenshots ${res.status}: ${body.slice(0, 200)}`);
    }
    console.info("[capture] POST ok", {
      ms: Math.round(performance.now() - tPost),
    });

    entry = (await res.json()) as ScreenshotEntry;
  }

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

  return { entry, clipboard: clipboardStatus, savedServer: options.saveServer };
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

/** Copy plain text to the OS clipboard with a fallback for insecure-context
 *  dev URLs. The async Clipboard API requires a secure context (HTTPS or
 *  localhost) — on http://<lan-ip> `navigator.clipboard` is undefined, so
 *  we fall back to a hidden textarea + `document.execCommand("copy")`,
 *  which is deprecated but still works in every current browser and is
 *  the only path that works on `http://`. Returns true on success. */
export async function copyText(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.writeText === "function" &&
    typeof window !== "undefined" &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  // Off-screen, but not display:none — execCommand("copy") needs the
  // textarea in the layout tree and selectable.
  textarea.style.position = "fixed";
  textarea.style.top = "-1000px";
  textarea.style.opacity = "0";
  textarea.setAttribute("readonly", "");
  document.body.appendChild(textarea);
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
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

/** Fetch the full-resolution original as an authenticated blob URL.
 *  Use this for the viewer + annotator — `fetchThumbBlobUrl` caps at
 *  400px on the longest edge, so any zoom or annotation off the thumb
 *  shows pixelation that isn't in the saved file. */
export async function fetchFullBlobUrl(id: string): Promise<string> {
  const res = await apiFetch(
    `/api/screenshots/${encodeURIComponent(id)}/download`,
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
