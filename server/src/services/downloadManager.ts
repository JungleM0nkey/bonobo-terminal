import EasyDl from "easydl";
import { resolve, basename, join } from "path";
import { mkdirSync, existsSync, unlinkSync, readdirSync, readFileSync, writeFileSync, renameSync, copyFileSync } from "fs";
import { EventEmitter } from "events";
import { LIMITS } from "../config/limits.js";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("downloads");
const MAX_CONCURRENT = 5;
const MAX_PERSISTED = 200;

// ---------------------------------------------------------------------------
// Persistence — server/data/downloads.json
// ---------------------------------------------------------------------------

const DOWNLOADS_PATH = join(SERVER_DATA_DIR, "downloads.json");

function ensureDataDir(): void {
  if (!existsSync(SERVER_DATA_DIR)) mkdirSync(SERVER_DATA_DIR, { recursive: true });
}

function loadPersistedEntries(): DownloadEntry[] {
  if (!existsSync(DOWNLOADS_PATH)) return [];
  try {
    const raw = readFileSync(DOWNLOADS_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as DownloadEntry[];
  } catch (err) {
    log.warn(`downloads.json is corrupt, starting fresh: ${err}`);
    return [];
  }
}

function saveEntries(entries: DownloadEntry[]): void {
  ensureDataDir();
  const trimmed = entries.slice(-MAX_PERSISTED);
  const tmpPath = `${DOWNLOADS_PATH}.tmp`;
  const bakPath = `${DOWNLOADS_PATH}.bak`;
  const serialized = JSON.stringify(trimmed, null, 2);
  writeFileSync(tmpPath, serialized, "utf-8");
  if (existsSync(DOWNLOADS_PATH)) {
    try { copyFileSync(DOWNLOADS_PATH, bakPath); } catch { /* non-fatal */ }
  }
  renameSync(tmpPath, DOWNLOADS_PATH);
}

/** Reject URLs targeting private/internal networks or non-HTTP schemes. */
function validateUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL");
  }

  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    throw new Error(`Blocked URL scheme: ${scheme}`);
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block obvious names
  if (hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0") {
    throw new Error("Downloads from localhost/loopback are not allowed");
  }

  // Block IPv6 loopback in bracket form
  if (hostname === "[::1]") {
    throw new Error("Downloads from localhost/loopback are not allowed");
  }

  // Check IPv4 private ranges
  const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 127 ||                         // 127.0.0.0/8
      a === 10 ||                           // 10.0.0.0/8
      (a === 172 && b >= 16 && b <= 31) ||  // 172.16.0.0/12
      (a === 192 && b === 168) ||           // 192.168.0.0/16
      (a === 169 && b === 254) ||           // 169.254.0.0/16 (link-local / cloud metadata)
      a === 0                               // 0.0.0.0/8
    ) {
      throw new Error("Downloads from private/internal IP addresses are not allowed");
    }
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DownloadStatus = "queued" | "downloading" | "paused" | "complete" | "error";

export interface StartDownloadOptions {
  /** Extra HTTP headers forwarded to EasyDL (e.g. Authorization for gated HF repos). */
  extraHeaders?: Record<string, string>;
  /**
   * Bypass the `LIMITS.maxDownloadSizeBytes` (default 2 GB) cap. The cap is a
   * guardrail for the generic `download_file` tool — multi-GB GGUFs going
   * through the model-portal install pipeline must opt out, otherwise the
   * metadata-event handler kills the download with an error message that
   * misleadingly tells the model to "use exec_command with wget/curl",
   * causing it to abandon the install macro and fish around manually.
   */
  skipSizeCheck?: boolean;
}

export interface DownloadEntry {
  id: string;
  url: string;
  filename: string;
  destPath: string;
  status: DownloadStatus;
  downloaded: number;
  total: number;
  speed: number;
  percent: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Download Manager
// ---------------------------------------------------------------------------

class DownloadManager extends EventEmitter {
  private downloads = new Map<string, DownloadEntry>();
  private instances = new Map<string, EasyDl>();
  private extraHeaders = new Map<string, Record<string, string>>();
  private skipSizeCheckSet = new Set<string>();
  private downloadDir: string;

  constructor() {
    super();
    this.downloadDir = process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");
    if (!existsSync(this.downloadDir)) {
      mkdirSync(this.downloadDir, { recursive: true });
    }
    this._loadFromDisk();
  }

  /** Restore persisted entries; reset any interrupted downloads to error. */
  private _loadFromDisk() {
    const entries = loadPersistedEntries();
    let resetCount = 0;
    for (const entry of entries) {
      if (entry.status === "downloading" || entry.status === "queued" || entry.status === "paused") {
        entry.status = "error";
        entry.error = "Server restarted";
        entry.speed = 0;
        resetCount++;
      }
      this.downloads.set(entry.id, entry);
    }
    if (entries.length > 0) {
      log.info(`Loaded ${entries.length} download entries from disk${resetCount > 0 ? ` (${resetCount} interrupted)` : ""}`);
    }
  }

  /** Start a new download. Returns the entry immediately (metadata resolved async). */
  async startDownload(url: string, filename?: string, options?: StartDownloadOptions): Promise<DownloadEntry> {
    validateUrl(url);

    if (this.instances.size >= MAX_CONCURRENT) {
      throw new Error(`Concurrency limit reached (max ${MAX_CONCURRENT} simultaneous downloads)`);
    }

    const id = crypto.randomUUID();

    // Derive filename from URL if not provided
    if (!filename) {
      try {
        const urlObj = new URL(url);
        const pathSegments = urlObj.pathname.split("/").filter(Boolean);
        filename = decodeURIComponent(pathSegments[pathSegments.length - 1] || "download");
      } catch {
        filename = "download";
      }
    }

    // Sanitize filename to prevent path traversal
    filename = basename(filename);
    if (!filename || filename === "." || filename === "..") {
      filename = "download";
    }

    const destPath = resolve(this.downloadDir, filename);

    const entry: DownloadEntry = {
      id,
      url,
      filename,
      destPath,
      status: "queued",
      downloaded: 0,
      total: 0,
      speed: 0,
      percent: 0,
    };

    this.downloads.set(id, entry);
    if (options?.extraHeaders && Object.keys(options.extraHeaders).length > 0) {
      this.extraHeaders.set(id, options.extraHeaders);
    }
    if (options?.skipSizeCheck) {
      this.skipSizeCheckSet.add(id);
    }
    this._persist();
    this._startInstance(id, entry);
    return entry;
  }

  /** Pause an active download (destroys the EasyDL instance; resume recreates it). */
  pauseDownload(id: string): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry || entry.status !== "downloading") return entry ?? null;

    const instance = this.instances.get(id);
    if (instance) {
      instance.destroy();
      this.instances.delete(id);
    }

    entry.status = "paused";
    entry.speed = 0;
    this._persist();
    this.emit("update", id, entry);
    return entry;
  }

  /** Resume a paused download. EasyDL auto-detects existing chunks. */
  resumeDownload(id: string): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry || entry.status !== "paused") return entry ?? null;

    entry.status = "queued";
    this._persist();
    this.emit("update", id, entry);
    this._startInstance(id, entry);
    return entry;
  }

  /** Cancel and remove a download, cleaning up partial files. */
  cancelDownload(id: string): boolean {
    const entry = this.downloads.get(id);
    if (!entry) return false;

    const instance = this.instances.get(id);
    if (instance) {
      instance.destroy();
      this.instances.delete(id);
    }

    // Clean up chunk files
    this._cleanupChunks(entry.destPath);

    this.downloads.delete(id);
    this.extraHeaders.delete(id);
    this.skipSizeCheckSet.delete(id);
    this._persist();
    this.emit("removed", id);
    return true;
  }

  /**
   * Register an externally-completed download (e.g. yt-dlp) so it appears
   * in the Downloads tab without going through the EasyDL pipeline.
   */
  registerCompleted(opts: { url: string; filename: string; destPath: string; totalBytes: number }): DownloadEntry {
    const id = crypto.randomUUID();
    const entry: DownloadEntry = {
      id,
      url: opts.url,
      filename: opts.filename,
      destPath: opts.destPath,
      status: "complete",
      downloaded: opts.totalBytes,
      total: opts.totalBytes,
      speed: 0,
      percent: 100,
    };
    this.downloads.set(id, entry);
    this._persist();
    this.emit("update", id, entry);
    return entry;
  }

  /** Cancel all downloads, cleaning up partial files. Returns count removed. */
  cancelAll(): number {
    const ids = Array.from(this.downloads.keys());
    for (const id of ids) {
      const instance = this.instances.get(id);
      if (instance) {
        instance.destroy();
        this.instances.delete(id);
      }
      const entry = this.downloads.get(id);
      if (entry) this._cleanupChunks(entry.destPath);
      this.downloads.delete(id);
      this.extraHeaders.delete(id);
      this.skipSizeCheckSet.delete(id);
      this.emit("removed", id);
    }
    this._persist();
    return ids.length;
  }

  listDownloads(): DownloadEntry[] {
    return Array.from(this.downloads.values());
  }

  getDownload(id: string): DownloadEntry | null {
    return this.downloads.get(id) ?? null;
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  /**
   * Decide whether a download with reported `size` is allowed under the
   * configured cap. Downloads that opted into `skipSizeCheck` (model-portal
   * install pipeline, etc.) bypass the cap entirely.
   *
   * Extracted from the metadata-event handler so it can be exercised in
   * isolation by `downloadManager.skipSizeCheck.test.ts` without spinning
   * up a real EasyDL instance.
   */
  private _checkSize(id: string, size: number): { ok: true } | { ok: false; error: string } {
    if (this.skipSizeCheckSet.has(id)) return { ok: true };
    if (size <= LIMITS.maxDownloadSizeBytes) return { ok: true };
    const sizeGb = (size / 1024 / 1024 / 1024).toFixed(1);
    const limitGb = (LIMITS.maxDownloadSizeBytes / 1024 / 1024 / 1024).toFixed(1);
    return {
      ok: false,
      error: `File size ${sizeGb} GB exceeds ${limitGb} GB limit. Use exec_command with wget/curl for larger files.`,
    };
  }

  private _startInstance(id: string, entry: DownloadEntry) {
    const headers = this.extraHeaders.get(id);
    const dl = new EasyDl(entry.url, entry.destPath, {
      connections: 5,
      existBehavior: "new_file",
      maxRetry: 3,
      retryDelay: 1000,
      retryBackoff: 1000,
      reportInterval: 500,
      ...(headers ? { httpOptions: { headers } } : {}),
    });

    this.instances.set(id, dl);

    dl.on("metadata", (meta) => {
      entry.total = meta.size;
      entry.destPath = meta.savedFilePath ?? entry.destPath;

      const verdict = this._checkSize(id, meta.size);
      if (!verdict.ok) {
        dl.destroy();
        this.instances.delete(id);
        this._cleanupChunks(entry.destPath);
        entry.status = "error";
        entry.error = verdict.error;
        this._persist();
        this.emit("update", id, entry);
        return;
      }

      entry.status = "downloading";
      this.emit("update", id, entry);
    });

    dl.on("progress", (report) => {
      entry.downloaded = report.total.bytes ?? 0;
      entry.speed = report.total.speed ?? 0;
      entry.percent = Math.round(report.total.percentage * 100) / 100;
      entry.status = "downloading";
      this.emit("update", id, entry);
    });

    dl.on("end", () => {
      entry.status = "complete";
      entry.percent = 100;
      entry.speed = 0;
      entry.downloaded = entry.total;
      this.instances.delete(id);
      this.extraHeaders.delete(id);
      this.skipSizeCheckSet.delete(id);
      this._persist();
      this.emit("update", id, entry);
    });

    dl.on("error", (err) => {
      entry.status = "error";
      entry.error = err.message;
      entry.speed = 0;
      this.instances.delete(id);
      this.extraHeaders.delete(id);
      this.skipSizeCheckSet.delete(id);
      this._persist();
      this.emit("update", id, entry);
    });

    // start() returns the EasyDl instance (not a Promise); errors are
    // delivered via the "error" event handler above, so fire-and-forget is safe.
    dl.start();
  }

  /** Destroy all active downloads for graceful shutdown. */
  destroy() {
    for (const instance of this.instances.values()) {
      try { instance.destroy(); } catch { /* best effort */ }
    }
    this.instances.clear();
    this.extraHeaders.clear();
    this.skipSizeCheckSet.clear();
    this.downloads.clear();
  }

  /** Persist current entries to disk (excludes transient fields like speed). */
  private _persist() {
    try {
      const entries = Array.from(this.downloads.values()).map((e) => ({
        ...e,
        speed: 0, // transient — not meaningful after reload
      }));
      saveEntries(entries);
    } catch (err) {
      log.warn(`Failed to persist downloads: ${err}`);
    }
  }

  /** Remove leftover chunk files. EasyDL 1.x writes shards as
   *  `<file>.$$<N>` for completed chunks and `<file>.$$<N>$PART` for the
   *  in-flight chunk. Older versions wrote `<file>.<N>`. We match all three
   *  to stay forward- and backward-compatible.
   *  See node_modules/.../easydl/dist/index.js for the canonical naming. */
  private static readonly CHUNK_RE = /\.(?:\$\$\d+(?:\$PART)?|\d+)$/;

  private _cleanupChunks(destPath: string) {
    try {
      // Remove the main file if it exists
      if (existsSync(destPath)) unlinkSync(destPath);

      const dir = resolve(destPath, "..");
      const base = destPath.split("/").pop() ?? "";
      if (!base) return;

      const files = readdirSync(dir);
      for (const f of files) {
        if (f.startsWith(base + ".") && DownloadManager.CHUNK_RE.test(f)) {
          try { unlinkSync(resolve(dir, f)); } catch { /* ignore */ }
        }
      }
    } catch { /* best effort */ }
  }
}

export const downloadManager = new DownloadManager();
