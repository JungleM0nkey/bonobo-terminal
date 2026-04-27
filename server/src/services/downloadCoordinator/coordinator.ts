import { EventEmitter } from "events";
import { resolve, basename } from "path";
import { existsSync, readdirSync, unlinkSync } from "fs";
import { createLogger } from "../../utils/logger.js";
import {
  loadPersistedEntries,
  saveEntries,
  upgradeEntry,
} from "./persistence.js";
import type {
  DownloadEntry,
  DownloadGroup,
  DownloadSource,
  GroupKind,
  GroupPostProcessor,
} from "./types.js";
import {
  startEasyDL,
} from "./transport/easydl.js";
import type {
  EasyDLLike,
  TransportHandle,
} from "./transport/easydl.js";
import { ProgressThrottler } from "./progressThrottler.js";

const log = createLogger("downloadCoordinator");

const MAX_CONCURRENT = 5;
const PROGRESS_THROTTLE_MS = 500;

// ---------------------------------------------------------------------------
// URL Validation (ported verbatim from legacy downloadManager.ts)
// ---------------------------------------------------------------------------

/** Reject URLs targeting private/internal networks or non-HTTP schemes. */
export function validateUrl(url: string): void {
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
// Errors
// ---------------------------------------------------------------------------

/** Thrown by waitForCompletion when the requested id is not tracked. */
export class UnknownDownloadError extends Error {
  constructor(public readonly id: string) {
    super(`Unknown download id: ${id}`);
    this.name = "UnknownDownloadError";
  }
}

function makeFailureError(entry: DownloadEntry): Error {
  const msg = entry.error ?? "Download failed";
  // Preserve the original message in .cause so callers can branch on it.
  return new Error(`Download ${entry.id} failed: ${msg}`, { cause: new Error(msg) });
}

function makeAbortError(): Error {
  return new DOMException("The operation was aborted", "AbortError");
}

// ---------------------------------------------------------------------------
// Constructor options
// ---------------------------------------------------------------------------

export interface CoordinatorPersistence {
  load: () => Record<string, unknown>[];
  save: (entries: DownloadEntry[]) => void;
}

export interface CoordinatorOptions {
  /**
   * Persistence adapter. Defaults to the real file-backed implementation.
   * Override in tests to keep things hermetic.
   */
  persistence?: CoordinatorPersistence;
  /** Directory where managed downloads are saved. Defaults to ~/Downloads. */
  downloadDir?: string;
  /**
   * DI seam for EasyDL factory — tests inject a FakeEasyDL here.
   * Production callers omit this; the real EasyDl constructor is used.
   */
  easydlFactory?: (url: string, destPath: string, opts: unknown) => EasyDLLike;
}

const defaultPersistence: CoordinatorPersistence = {
  load: loadPersistedEntries,
  save: saveEntries,
};

// ---------------------------------------------------------------------------
// DownloadCoordinator
// ---------------------------------------------------------------------------

export class DownloadCoordinator extends EventEmitter {
  private downloads = new Map<string, DownloadEntry>();
  // Active transport handles for managed downloads (keyed by download id)
  private handles = new Map<string, TransportHandle>();
  // Per-entry progress throttlers
  private throttlers = new Map<string, ProgressThrottler>();
  // Extra headers for resume (need to reconstruct the transport)
  private extraHeaders = new Map<string, Record<string, string>>();

  // Populated by Task 8
  private groups = new Map<string, DownloadGroup>();
  private postProcessors = new Map<string, GroupPostProcessor>();

  private persistence: CoordinatorPersistence;
  private downloadDir: string;
  private easydlFactory?: (url: string, destPath: string, opts: unknown) => EasyDLLike;

  constructor(opts: CoordinatorOptions = {}) {
    super();
    this.persistence = opts.persistence ?? defaultPersistence;
    this.downloadDir =
      opts.downloadDir ??
      (process.env.DOWNLOAD_DIR
        ? resolve(process.env.DOWNLOAD_DIR)
        : resolve(process.env.HOME ?? "/tmp", "Downloads"));
    this.easydlFactory = opts.easydlFactory;
    this._loadFromDisk();
  }

  // -------------------------------------------------------------------------
  // Reads — working
  // -------------------------------------------------------------------------

  /** The directory where managed downloads land. Transport modules (Task 5+) use this. */
  get dir(): string {
    return this.downloadDir;
  }

  listDownloads(): DownloadEntry[] {
    return Array.from(this.downloads.values());
  }

  getDownload(id: string): DownloadEntry | null {
    return this.downloads.get(id) ?? null;
  }

  // -------------------------------------------------------------------------
  // Managed downloads — EasyDL transport (Task 5)
  // -------------------------------------------------------------------------

  /** Start a new managed download via EasyDL. Returns the entry immediately. */
  async startManagedDownload(opts: {
    url: string;
    filename?: string;
    extraHeaders?: Record<string, string>;
    source?: DownloadSource;
    groupId?: string;
    meta?: Record<string, unknown>;
  }): Promise<DownloadEntry> {
    validateUrl(opts.url);

    // Concurrency cap on active handles (same as legacy MAX_CONCURRENT = 5)
    if (this.handles.size >= MAX_CONCURRENT) {
      throw new Error(`Concurrency limit reached (max ${MAX_CONCURRENT} simultaneous downloads)`);
    }

    const id = crypto.randomUUID();
    let { filename } = opts;

    // Derive filename from URL if not provided
    if (!filename) {
      try {
        const urlObj = new URL(opts.url);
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
      groupId: opts.groupId ?? null,
      source: opts.source ?? "easydl",
      url: opts.url,
      filename,
      destPath,
      status: "queued",
      downloaded: 0,
      total: 0,
      speed: 0,
      percent: 0,
      startedAt: Date.now(),
      ...(opts.meta ? { meta: opts.meta } : {}),
    };

    this.downloads.set(id, entry);
    if (opts.extraHeaders && Object.keys(opts.extraHeaders).length > 0) {
      this.extraHeaders.set(id, opts.extraHeaders);
    }
    this._persist();

    this._startTransport(id, entry);

    return entry;
  }

  // -------------------------------------------------------------------------
  // Pause / resume — Task 5
  // -------------------------------------------------------------------------

  /** Pause an active download. Only acts when status === "downloading". */
  pauseDownload(id: string): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry) return null;
    if (entry.status !== "downloading") return entry;

    const handle = this.handles.get(id);
    if (handle) {
      handle.cancel();
      this.handles.delete(id);
    }
    this.throttlers.delete(id);

    entry.status = "paused";
    entry.speed = 0;
    this._persist();
    this.emit("update", id, entry);
    return entry;
  }

  /** Resume a paused download. EasyDL auto-detects existing chunks. */
  resumeDownload(id: string): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry) return null;
    if (entry.status !== "paused") return entry;

    entry.status = "queued";
    this._persist();
    this.emit("update", id, entry);
    this._startTransport(id, entry);
    return entry;
  }

  // -------------------------------------------------------------------------
  // Cancellation — working + transport teardown (Task 5)
  // -------------------------------------------------------------------------

  /**
   * Remove a download from the map and emit "removed".
   * Also tears down the active transport handle and cleans up chunk files.
   */
  cancelDownload(id: string): boolean {
    if (!this.downloads.has(id)) return false;

    const handle = this.handles.get(id);
    if (handle) {
      handle.cancel();
      this.handles.delete(id);
    }
    this.throttlers.delete(id);

    const entry = this.downloads.get(id)!;
    this._cleanupChunks(entry.destPath);

    this.downloads.delete(id);
    this.extraHeaders.delete(id);
    this._persist();
    this.emit("removed", id);
    return true;
  }

  /** Cancel all known downloads. Returns number of entries removed. */
  cancelAll(): number {
    const ids = Array.from(this.downloads.keys());
    for (const id of ids) {
      const handle = this.handles.get(id);
      if (handle) {
        handle.cancel();
        this.handles.delete(id);
      }
      this.throttlers.delete(id);
      const entry = this.downloads.get(id);
      if (entry) this._cleanupChunks(entry.destPath);
      this.downloads.delete(id);
      this.extraHeaders.delete(id);
      this.emit("removed", id);
    }
    this._persist();
    return ids.length;
  }

  // -------------------------------------------------------------------------
  // Back-compat aliases (Task 4 shim support)
  // -------------------------------------------------------------------------

  /**
   * Back-compat alias for startManagedDownload.
   * Used by legacy callers (downloadFile.ts, routes/downloads.ts, modelPortal/download.ts).
   * Task 14+ will replace these with registerExternal where appropriate.
   */
  async startDownload(
    url: string,
    filename?: string,
    options?: { extraHeaders?: Record<string, string> },
  ): Promise<DownloadEntry> {
    return this.startManagedDownload({
      url,
      filename,
      extraHeaders: options?.extraHeaders,
    });
  }

  /**
   * Register an externally-completed download so it appears in the Downloads tab.
   * Back-compat with the legacy registerCompleted() API.
   * Will be retired in Task 14 when yt-dlp/gallery-dl get live progress.
   */
  registerCompleted(opts: {
    url: string;
    filename: string;
    destPath: string;
    totalBytes: number;
    source?: DownloadSource;
  }): DownloadEntry {
    const id = crypto.randomUUID();
    const entry: DownloadEntry = {
      id,
      groupId: null,
      source: opts.source ?? "easydl",
      url: opts.url,
      filename: opts.filename,
      destPath: opts.destPath,
      status: "complete",
      downloaded: opts.totalBytes,
      total: opts.totalBytes,
      speed: 0,
      percent: 100,
      startedAt: Date.now(),
    };
    this.downloads.set(id, entry);
    this._persist();
    this.emit("update", id, entry);
    return entry;
  }

  // -------------------------------------------------------------------------
  // External downloads — NOT implemented (Task 14+)
  // -------------------------------------------------------------------------

  registerExternal(_opts: {
    url: string;
    filename: string;
    destPath: string;
    source?: DownloadSource;
    groupId?: string;
    meta?: Record<string, unknown>;
  }): DownloadEntry {
    throw new Error(
      "registerExternal: not implemented (Task 14+)",
    );
  }

  reportExternalProgress(
    _id: string,
    _p: { downloaded: number; total: number; speed: number; percent: number },
  ): void {
    throw new Error(
      "reportExternalProgress: not implemented (Task 14+)",
    );
  }

  markExternalComplete(_id: string, _opts?: { totalBytes?: number }): void {
    throw new Error(
      "markExternalComplete: not implemented (Task 14+)",
    );
  }

  markExternalError(_id: string, _error: string): void {
    throw new Error(
      "markExternalError: not implemented (Task 14+)",
    );
  }

  // -------------------------------------------------------------------------
  // Wait helper (Task 7)
  // -------------------------------------------------------------------------

  /**
   * Resolve when `id`'s entry reaches a terminal state.
   *
   * - status === "complete"   -> resolves with the entry
   * - status === "error"      -> rejects with Error whose .cause carries the original message
   * - "removed" emit for `id` -> rejects with cancellation Error
   * - signal aborts           -> cancels the underlying download and rejects with AbortError
   * - id unknown at call time -> rejects synchronously with UnknownDownloadError
   *
   * Listeners are removed on every exit path; no leaks.
   */
  waitForCompletion(
    id: string,
    opts?: { signal?: AbortSignal },
  ): Promise<DownloadEntry> {
    const signal = opts?.signal;

    return new Promise<DownloadEntry>((resolve, reject) => {
      const existing = this.downloads.get(id);
      if (!existing) {
        reject(new UnknownDownloadError(id));
        return;
      }

      // Synchronous short-circuit for already-terminal entries.
      if (existing.status === "complete") {
        resolve(existing);
        return;
      }
      if (existing.status === "error") {
        reject(makeFailureError(existing));
        return;
      }

      if (signal?.aborted) {
        // Best-effort cancel; entry may already be gone.
        this.cancelDownload(id);
        reject(makeAbortError());
        return;
      }

      const onUpdate = (updatedId: string, entry: DownloadEntry): void => {
        if (updatedId !== id) return;
        if (entry.status === "complete") {
          cleanup();
          resolve(entry);
          return;
        }
        if (entry.status === "error") {
          cleanup();
          reject(makeFailureError(entry));
        }
      };

      const onRemoved = (removedId: string): void => {
        if (removedId !== id) return;
        cleanup();
        reject(new Error(`Download ${id} was cancelled`));
      };

      const onAbort = (): void => {
        cleanup();
        // Cancel under the listener-cleanup so we don't observe our own removed event.
        this.cancelDownload(id);
        reject(makeAbortError());
      };

      const cleanup = (): void => {
        this.off("update", onUpdate);
        this.off("removed", onRemoved);
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
      };

      this.on("update", onUpdate);
      this.on("removed", onRemoved);
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  // -------------------------------------------------------------------------
  // Groups — NOT implemented (Task 8)
  // -------------------------------------------------------------------------

  createGroup(_opts: { kind: GroupKind; meta?: Record<string, unknown> }): DownloadGroup {
    throw new Error(
      "createGroup: not implemented (Task 8)",
    );
  }

  registerGroupPostProcessor(_kind: GroupKind, _fn: GroupPostProcessor): void {
    throw new Error(
      "registerGroupPostProcessor: not implemented (Task 8)",
    );
  }

  getGroup(_groupId: string): DownloadGroup | null {
    throw new Error(
      "getGroup: not implemented (Task 8)",
    );
  }

  findGroupByMember(_downloadId: string): DownloadGroup | null {
    throw new Error(
      "findGroupByMember: not implemented (Task 8)",
    );
  }

  listGroups(): DownloadGroup[] {
    throw new Error(
      "listGroups: not implemented (Task 8)",
    );
  }

  async cancelGroup(_groupId: string): Promise<boolean> {
    throw new Error(
      "cancelGroup: not implemented (Task 8)",
    );
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Graceful shutdown: tears down active transport handles, then clears state. */
  destroy(): void {
    // Tear down all active transport handles
    for (const handle of this.handles.values()) {
      try {
        handle.cancel();
      } catch {
        // best effort
      }
    }
    this.handles.clear();
    this.throttlers.clear();
    this.extraHeaders.clear();
    this.downloads.clear();
    this.groups.clear();
    this.postProcessors.clear();
    this.removeAllListeners();
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  /** Start the EasyDL transport for a download entry. */
  private _startTransport(id: string, entry: DownloadEntry): void {
    const extraHeaders = this.extraHeaders.get(id);
    const throttler = new ProgressThrottler(PROGRESS_THROTTLE_MS);
    this.throttlers.set(id, throttler);
    let firstProgress = true;

    const handle = startEasyDL(
      {
        url: entry.url,
        destPath: entry.destPath,
        extraHeaders,
        factory: this.easydlFactory,
      },
      {
        onMetadata: ({ totalBytes, savedFilePath }) => {
          if (!this.downloads.has(id)) return;
          entry.total = totalBytes;
          entry.destPath = savedFilePath;
          entry.status = "downloading";
          this._persist();
          this.emit("update", id, entry);
        },

        onProgress: ({ downloaded, speed, percent }) => {
          if (!this.downloads.has(id)) return;
          entry.downloaded = downloaded;
          entry.speed = speed;
          entry.percent = percent;
          entry.status = "downloading";

          // Always report the very first progress event so subscribers see something
          // quickly; also tick the throttler so subsequent calls respect the window.
          const ticked = throttler.shouldReport();
          if (firstProgress || ticked) {
            firstProgress = false;
            this.emit("update", id, entry);
          } else {
            firstProgress = false;
          }
        },

        onComplete: () => {
          if (!this.downloads.has(id)) return;
          entry.status = "complete";
          entry.percent = 100;
          entry.downloaded = entry.total;
          entry.speed = 0;
          this.handles.delete(id);
          this.throttlers.delete(id);
          this._persist();
          this.emit("update", id, entry);
        },

        onError: (err: Error) => {
          if (!this.downloads.has(id)) return;
          entry.status = "error";
          entry.error = err.message;
          entry.speed = 0;
          this.handles.delete(id);
          this.throttlers.delete(id);
          this._persist();
          this.emit("update", id, entry);
        },

        onSizeLimitExceeded: (sizeBytes: number, limitBytes: number) => {
          if (!this.downloads.has(id)) return;
          // Handle already destroyed by the transport
          this.handles.delete(id);
          this.throttlers.delete(id);
          this._cleanupChunks(entry.destPath);

          const sizeGb = (sizeBytes / 1024 / 1024 / 1024).toFixed(1);
          const limitGb = (limitBytes / 1024 / 1024 / 1024).toFixed(1);
          entry.status = "error";
          entry.error = `File size ${sizeGb} GB exceeds ${limitGb} GB limit. Use exec_command with wget/curl for larger files.`;
          entry.speed = 0;
          this._persist();
          this.emit("update", id, entry);
        },
      },
    );

    this.handles.set(id, handle);
  }

  /** Restore persisted entries; mark interrupted downloads as error. */
  private _loadFromDisk(): void {
    // upgradeEntry runs on every record regardless of the persistence adapter so
    // that schema defaults apply even when tests inject in-memory raw stubs.
    const raw = this.persistence.load();
    const entries = raw.map((r) => upgradeEntry(r));
    let resetCount = 0;
    for (const entry of entries) {
      if (
        entry.status === "downloading" ||
        entry.status === "queued" ||
        entry.status === "paused" ||
        entry.status === "verifying"
      ) {
        entry.status = "error";
        entry.error = "Server restarted";
        entry.speed = 0;
        resetCount++;
      }
      this.downloads.set(entry.id, entry);
    }
    if (entries.length > 0) {
      log.info(
        `Loaded ${entries.length} download entries from disk${
          resetCount > 0 ? ` (${resetCount} interrupted → error)` : ""
        }`,
      );
    }
  }

  /** Persist current entries, zeroing out transient speed values. */
  private _persist(): void {
    try {
      const entries = Array.from(this.downloads.values()).map((e) => ({
        ...e,
        speed: 0, // transient — meaningless after reload
      }));
      this.persistence.save(entries);
    } catch (err) {
      log.warn(`Failed to persist downloads: ${err}`);
    }
  }

  /** Remove leftover chunk files (EasyDL creates .0, .1, etc.). Ported from legacy. */
  private _cleanupChunks(destPath: string): void {
    try {
      // Remove the main file if it exists
      if (existsSync(destPath)) unlinkSync(destPath);

      // Remove chunk files (filename.0, filename.1, ...)
      const dir = resolve(destPath, "..");
      const base = destPath.split("/").pop() ?? "";
      if (!base) return;

      const files = readdirSync(dir);
      for (const f of files) {
        if (f.startsWith(base + ".") && /\.\d+$/.test(f)) {
          try {
            unlinkSync(resolve(dir, f));
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // best effort
    }
  }
}

// Singleton — callers can import this directly once Task 4's shim routes to it.
export const downloadCoordinator = new DownloadCoordinator();
