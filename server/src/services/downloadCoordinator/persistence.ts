import {
  existsSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  renameSync,
  mkdirSync,
} from "fs";
import { join } from "path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { createLogger } from "../../utils/logger.js";
import type { DownloadEntry } from "./types.js";

const log = createLogger("downloadCoordinator:persistence");

export const DOWNLOADS_PATH = join(SERVER_DATA_DIR, "downloads.json");
const MAX_PERSISTED = 200;

function ensureDataDir(): void {
  if (!existsSync(SERVER_DATA_DIR)) {
    mkdirSync(SERVER_DATA_DIR, { recursive: true });
  }
}

/**
 * Load entries from disk, applying schema upgrades for records written by the
 * legacy downloadManager (which lacked `source`, `groupId`, `startedAt`, `meta`).
 */
export function loadPersistedEntries(): DownloadEntry[] {
  if (!existsSync(DOWNLOADS_PATH)) return [];
  try {
    const raw = readFileSync(DOWNLOADS_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(upgradeEntry);
  } catch (err) {
    log.warn(`downloads.json is corrupt, starting fresh: ${err}`);
    return [];
  }
}

/** Atomic write via .tmp + .bak — same pattern as legacy downloadManager. */
export function saveEntries(entries: DownloadEntry[]): void {
  ensureDataDir();
  const trimmed = entries.slice(-MAX_PERSISTED);
  const tmpPath = `${DOWNLOADS_PATH}.tmp`;
  const bakPath = `${DOWNLOADS_PATH}.bak`;
  const serialized = JSON.stringify(trimmed, null, 2);
  writeFileSync(tmpPath, serialized, "utf-8");
  if (existsSync(DOWNLOADS_PATH)) {
    try {
      copyFileSync(DOWNLOADS_PATH, bakPath);
    } catch {
      // non-fatal backup failure
    }
  }
  renameSync(tmpPath, DOWNLOADS_PATH);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Fill in fields added in Phase 10 so old persisted rows load cleanly.
 * Exported so the coordinator can apply it to any persistence adapter
 * (including injected test mocks) uniformly.
 */
export function upgradeEntry(raw: Record<string, unknown>): DownloadEntry {
  return {
    id: String(raw.id ?? ""),
    groupId: raw.groupId !== undefined ? (raw.groupId as string | null) : null,
    source: raw.source !== undefined ? (raw.source as DownloadEntry["source"]) : "easydl",
    url: String(raw.url ?? ""),
    filename: String(raw.filename ?? ""),
    destPath: String(raw.destPath ?? ""),
    status: (raw.status as DownloadEntry["status"]) ?? "error",
    downloaded: Number(raw.downloaded ?? 0),
    total: Number(raw.total ?? 0),
    speed: Number(raw.speed ?? 0),
    percent: Number(raw.percent ?? 0),
    // In-flight epoch is lost after restart; Date.now() is the only sensible default.
    startedAt: raw.startedAt !== undefined ? Number(raw.startedAt) : Date.now(),
    ...(raw.error !== undefined ? { error: String(raw.error) } : {}),
    ...(raw.meta !== undefined ? { meta: raw.meta as Record<string, unknown> } : {}),
  };
}
