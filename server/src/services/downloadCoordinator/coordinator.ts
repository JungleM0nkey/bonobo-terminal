import { EventEmitter } from "events";
import { resolve } from "path";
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

const log = createLogger("downloadCoordinator");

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
  // Populated by Task 8
  private groups = new Map<string, DownloadGroup>();
  private postProcessors = new Map<string, GroupPostProcessor>();

  private persistence: CoordinatorPersistence;
  private downloadDir: string;

  constructor(opts: CoordinatorOptions = {}) {
    super();
    this.persistence = opts.persistence ?? defaultPersistence;
    this.downloadDir =
      opts.downloadDir ??
      (process.env.DOWNLOAD_DIR
        ? resolve(process.env.DOWNLOAD_DIR)
        : resolve(process.env.HOME ?? "/tmp", "Downloads"));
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
  // Cancellation — working (in-memory only; transport handles are Task 5+)
  // -------------------------------------------------------------------------

  /**
   * Remove a download from the map and emit "removed".
   * Returns true if the entry existed, false if not found.
   * Transport-level teardown (destroying an active download handle) is Task 5.
   */
  cancelDownload(id: string): boolean {
    if (!this.downloads.has(id)) return false;
    this.downloads.delete(id);
    this._persist();
    this.emit("removed", id);
    return true;
  }

  /** Cancel all known downloads. Returns number of entries removed. */
  cancelAll(): number {
    const ids = Array.from(this.downloads.keys());
    for (const id of ids) {
      this.downloads.delete(id);
      this.emit("removed", id);
    }
    this._persist();
    return ids.length;
  }

  // -------------------------------------------------------------------------
  // Managed downloads — NOT implemented (Task 5/6 wires transports)
  // -------------------------------------------------------------------------

  async startManagedDownload(_opts: {
    url: string;
    filename?: string;
    source?: DownloadSource;
    groupId?: string;
    meta?: Record<string, unknown>;
  }): Promise<DownloadEntry> {
    throw new Error(
      "startManagedDownload: not implemented (Task 5/6 wires transports)",
    );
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
  // Pause / resume — NOT implemented (Task 5 wires transport handles)
  // -------------------------------------------------------------------------

  pauseDownload(_id: string): DownloadEntry | null {
    throw new Error(
      "pauseDownload: not implemented (Task 5 wires transports)",
    );
  }

  resumeDownload(_id: string): DownloadEntry | null {
    throw new Error(
      "resumeDownload: not implemented (Task 5 wires transports)",
    );
  }

  // -------------------------------------------------------------------------
  // Wait helper — NOT implemented (Task 7)
  // -------------------------------------------------------------------------

  async waitForCompletion(
    _id: string,
    _opts?: { timeoutMs?: number },
  ): Promise<DownloadEntry> {
    throw new Error(
      "waitForCompletion: not implemented (Task 7)",
    );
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

  /** Graceful shutdown: clears in-memory state (transport teardown is Task 5). */
  destroy(): void {
    this.downloads.clear();
    this.groups.clear();
    this.postProcessors.clear();
    this.removeAllListeners();
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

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
}

// Singleton — callers can import this directly once Task 4's shim routes to it.
// TODO(phase10-followup): lazy initialisation can be revisited once Task 4 swaps the legacy shim
export const downloadCoordinator = new DownloadCoordinator();
