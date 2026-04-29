/**
 * Pure parser for gallery-dl stdout/stderr lines.
 *
 * Each gallery-dl line is parsed into a single discriminated event or
 * `null` when the line is unrelated. The parser is additive — the inline
 * parser in {@link ../../../tools/download/deviantartDispatch.ts} remains
 * the active production path until Task 15 wires this module into the
 * DownloadCoordinator.
 *
 * Reference output patterns:
 *   /home/user/Downloads/deviantart/title_by_artist.png
 *   [deviantart][info] Requesting https://www.deviantart.com/...
 *   [download][info] Writing /home/user/Downloads/deviantart/file.png
 *   [gallery-dl][warning] HTTP 429: too many requests
 *   [deviantart][error] Authentication failed   (parsed as null in v1)
 */

export type GalleryDlProgressEvent =
  | { kind: "fileSaved"; path: string }
  | {
      kind: "info";
      source: string;
      level: "info" | "warning";
      message: string;
    };

// Source tag is alphanumeric plus dot/hyphen/underscore (gallery-dl uses
// names like "deviantart", "gallery-dl", "download"). \w covers digits too,
// so numeric source tags also parse cleanly.
const INFO_RE = /^\[([\w.-]+)\]\[(info|warning)\]\s*(.+)$/;

export function parseGalleryDlLine(
  line: string,
): GalleryDlProgressEvent | null {
  const trimmed = line.replace(/\r$/, "").trim();
  if (trimmed.length === 0) return null;

  // Absolute-path file line: starts with '/', not with '['.
  if (trimmed.startsWith("/") && !trimmed.startsWith("[")) {
    // Defensive sanity check: a saved file should at minimum contain a '.'
    // (extension) somewhere. Bare paths like "/" or "/etc" are noise.
    // Path-to-download-dir filtering is the dispatcher's responsibility,
    // not the parser's.
    if (!trimmed.includes(".")) return null;
    return { kind: "fileSaved", path: trimmed };
  }

  const info = INFO_RE.exec(trimmed);
  if (info) {
    const [, source, level, message] = info;
    return {
      kind: "info",
      source,
      level: level as "info" | "warning",
      message: message.trim(),
    };
  }

  // Errors ([source][error]), bare [source] tags, and everything else fall
  // through to null. Errors are intentionally skipped in v1 — the dispatcher
  // greps stderr for error lines independently.
  return null;
}
