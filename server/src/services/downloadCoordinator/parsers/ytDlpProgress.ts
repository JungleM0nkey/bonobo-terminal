/**
 * Pure parser for yt-dlp stdout/stderr lines.
 *
 * Each yt-dlp line is parsed into a single discriminated event or `null`
 * when the line is unrelated. The parser is deliberately additive — the
 * inline parser in {@link ../../../tools/download/youtubeDispatch.ts}
 * remains the active production path until Task 14 wires this module
 * into the DownloadCoordinator.
 *
 * Reference output patterns:
 *   [download] Destination: ./Big Buck Bunny [aqz-KE-bpKQ].mp4
 *   [download]   1.4% of   15.84MiB at    2.34MiB/s ETA 00:05
 *   [download]  45.2% of   15.84MiB at  Unknown B/s ETA Unknown
 *   [download] 100.0% of   15.84MiB in 00:06
 *   [download] ./file.mp4 has already been downloaded
 *   [Merger] Merging formats into "./file.mp4"
 */

export type YtDlpProgressEvent =
  | { kind: "destination"; path: string }
  | {
      kind: "progress";
      percent: number;
      totalBytes: number;
      speedBps: number | null;
      etaSeconds: number | null;
    }
  | { kind: "merge"; path: string }
  | { kind: "complete" }
  | { kind: "alreadyDone"; path: string };

const SIZE_UNITS: Record<string, number> = {
  B: 1,
  KiB: 1024,
  MiB: 1024 * 1024,
  GiB: 1024 * 1024 * 1024,
  TiB: 1024 * 1024 * 1024 * 1024,
};

/**
 * Convert a size token like "15.84MiB" into bytes. Returns null on parse failure.
 */
function parseSize(value: string, unit: string): number | null {
  const num = Number.parseFloat(value);
  if (!Number.isFinite(num)) return null;
  const multiplier = SIZE_UNITS[unit];
  if (multiplier === undefined) return null;
  return num * multiplier;
}

/**
 * Convert "MM:SS" or "HH:MM:SS" into seconds. Returns null on parse failure
 * or sentinel values like "Unknown".
 */
function parseEta(value: string): number | null {
  if (value === "Unknown") return null;
  const parts = value.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const numeric = parts.map((p) => Number.parseInt(p, 10));
  if (numeric.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) {
    const [mm, ss] = numeric as [number, number];
    return mm * 60 + ss;
  }
  const [hh, mm, ss] = numeric as [number, number, number];
  return hh * 3600 + mm * 60 + ss;
}

const DESTINATION_RE = /^\[download\] Destination: (.+)$/;
const MERGE_RE = /^\[Merger\] Merging formats into "(.+)"$/;
const ALREADY_DONE_RE = /^\[download\] (.+?) has already been downloaded(?:.*)?$/;
// percent | total-num | total-unit | speed-num-or-Unknown | speed-unit (optional /s suffix; may be space-separated when speed is "Unknown") | eta
const PROGRESS_RE =
  /^\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+)(\S+)\s+(?:at\s+([\d.]+|Unknown)\s*(\S*)\s+ETA\s+(\S+)|in\s+(\S+))$/;

export function parseYtDlpLine(line: string): YtDlpProgressEvent | null {
  const trimmed = line.replace(/\r$/, "");

  const dest = DESTINATION_RE.exec(trimmed);
  if (dest) {
    // Note: only [download] Destination is captured; [ExtractAudio]
    // Destination lines fall through to null per Task 12 spec.
    return { kind: "destination", path: dest[1].trim() };
  }

  const merge = MERGE_RE.exec(trimmed);
  if (merge) {
    return { kind: "merge", path: merge[1] };
  }

  const already = ALREADY_DONE_RE.exec(trimmed);
  if (already) {
    return { kind: "alreadyDone", path: already[1].trim() };
  }

  const prog = PROGRESS_RE.exec(trimmed);
  if (prog) {
    const [, pctStr, sizeNum, sizeUnit, speedNum, speedUnit, etaStr, inDur] =
      prog;
    const percent = Number.parseFloat(pctStr);
    if (!Number.isFinite(percent)) return null;
    const totalBytes = parseSize(sizeNum, sizeUnit);
    if (totalBytes === null) return null;

    // 100% terminal line — emit `complete` instead of `progress` for a clear
    // downstream signal. yt-dlp renders this as either
    //   "[download] 100.0% of 15.84MiB in 00:06" (download done)
    //   "[download] 100.0% of 15.84MiB at  X/s ETA 00:00" (rare tail)
    // both are treated as completion.
    if (percent >= 100) {
      return { kind: "complete" };
    }

    // Mid-progress line. inDur is mutually exclusive with speed/eta: if we
    // matched the "in NN:NN" form on a sub-100% line, the speed/eta groups
    // are absent. Bail rather than half-emit.
    if (speedNum === undefined || etaStr === undefined) {
      void inDur;
      return null;
    }

    let speedBps: number | null = null;
    if (speedNum !== "Unknown") {
      // speedUnit looks like "MiB/s"; strip "/s" before lookup.
      const cleanUnit = speedUnit.endsWith("/s")
        ? speedUnit.slice(0, -2)
        : speedUnit;
      speedBps = parseSize(speedNum, cleanUnit);
    }

    const etaSeconds = parseEta(etaStr);

    return {
      kind: "progress",
      percent,
      totalBytes,
      speedBps,
      etaSeconds,
    };
  }

  return null;
}
