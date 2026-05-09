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
import { runOrphanCleanup } from "./orphanCleanup.js";
import { evaluateMembersForCompletion } from "./groups.js";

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
  /** Skip startup orphan-file GC. Tests with hermetic tmp dirs use this so
   *  the cleanup pass doesn't touch fixtures. Production paths leave it
   *  unset so cleanup runs once per process. */
  skipOrphanCleanup?: boolean;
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
  // Per-entry max-bytes override. The HF model install path passes
  // Number.POSITIVE_INFINITY so multi-GB GGUFs bypass the generic 2 GB
  // `download_file` cap. Stored separately from `extraHeaders` so the
  // lifecycle is independent.
  private maxBytesOverrides = new Map<string, number>();
  // Per-entry progress throttlers for externally-driven entries
  // (yt-dlp / gallery-dl). Kept separate from `throttlers` so the lifecycles
  // don't collide with managed-transport bookkeeping.
  private externalThrottlers = new Map<string, { throttler: ProgressThrottler; firstProgress: boolean }>();

  // NOTE: groups + postProcessors are NOT persisted across restarts.
  // On restart, member entries reload as status="error" ("Server restarted")
  // and group state is lost. Frontend must treat missing groups as failed.
  private groups = new Map<string, DownloadGroup>();
  private postProcessors = new Map<string, GroupPostProcessor>();
  /**
   * Set of group ids currently being torn down via cancelGroup(). While a
   * group id is in this set, member cancellations triggered by the fan-out
   * loop must NOT re-fire a per-group `group:error` emit — cancelGroup itself
   * owns that emit. Cleared at the end of cancelGroup().
   */
  private cancellingGroups = new Set<string>();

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

    // GC orphan .part / chunk files left over from previous runs (e.g. process
    // killed mid-download). Live entries are protected via knownPaths; files
    // newer than 5 minutes are also skipped to avoid racing in-flight work.
    if (!opts.skipOrphanCleanup) {
      const knownPaths = new Set<string>();
      for (const e of this.downloads.values()) {
        if (e.status === "downloading" || e.status === "paused" || e.status === "queued") {
          knownPaths.add(e.destPath);
        }
      }
      runOrphanCleanup({ root: this.downloadDir, knownPaths });
    }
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
    /** Override the size cap (LIMITS.maxDownloadSizeBytes). The HF model
     *  install path passes Number.POSITIVE_INFINITY here so multi-GB GGUFs
     *  don't trip the generic 2 GB cap meant for `download_file`. */
    maxBytes?: number;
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

    // Validate group membership BEFORE we mutate any maps so a bad groupId
    // doesn't leave a half-attached entry behind.
    if (opts.groupId) {
      const group = this.groups.get(opts.groupId);
      if (!group) {
        throw new Error(`Unknown group: ${opts.groupId}`);
      }
      if (group.status !== "downloading") {
        // A terminal group cannot accept new members.
        throw new Error(`Group ${opts.groupId} is not accepting new members (status: ${group.status})`);
      }
      group.memberIds.push(id);
    }

    this.downloads.set(id, entry);
    if (opts.extraHeaders && Object.keys(opts.extraHeaders).length > 0) {
      this.extraHeaders.set(id, opts.extraHeaders);
    }
    if (opts.maxBytes !== undefined) {
      this.maxBytesOverrides.set(id, opts.maxBytes);
    }
    this._persist();

    if (opts.groupId) {
      const group = this.groups.get(opts.groupId)!;
      this.emit("group:update", group.id, group);
    }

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
    this.externalThrottlers.delete(id);

    const entry = this.downloads.get(id)!;
    const owningGroupId = entry.groupId;
    this._cleanupChunks(entry.destPath);

    this.downloads.delete(id);
    this.extraHeaders.delete(id);
    this.maxBytesOverrides.delete(id);
    this._persist();
    this.emit("removed", id);

    // If this member belonged to a group AND the group isn't already being
    // torn down by cancelGroup(), fail the group. Mid-flight cancellation of
    // one member breaks the group's "all members complete" invariant.
    if (owningGroupId && !this.cancellingGroups.has(owningGroupId)) {
      this._failGroup(owningGroupId, `Member ${id} cancelled`);
    }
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
      this.externalThrottlers.delete(id);
      const entry = this.downloads.get(id);
      if (entry) this._cleanupChunks(entry.destPath);
      this.downloads.delete(id);
      this.extraHeaders.delete(id);
      this.maxBytesOverrides.delete(id);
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
  // External downloads (Task 14) — entries driven by an external process
  // (yt-dlp, gallery-dl, ...) where progress is parsed from stdout instead
  // of being emitted by a managed transport.
  //
  // Persistence policy: we _persist() only on terminal transitions
  // (registerExternal / markExternalComplete / markExternalError) so a chatty
  // progress stream doesn't thrash the JSON file. The transient `downloaded`
  // / `speed` / `percent` fields are intentionally non-durable.
  // -------------------------------------------------------------------------

  /**
   * Track an externally-driven download. The returned entry starts in
   * "downloading" state — callers that have already finished the file should
   * use {@link registerCompleted} instead.
   */
  registerExternal(opts: {
    url: string;
    filename: string;
    destPath: string;
    source?: DownloadSource;
    groupId?: string;
    meta?: Record<string, unknown>;
  }): DownloadEntry {
    // Validate group membership BEFORE we mutate any maps.
    if (opts.groupId) {
      const group = this.groups.get(opts.groupId);
      if (!group) {
        throw new Error(`Unknown group: ${opts.groupId}`);
      }
      if (group.status !== "downloading") {
        throw new Error(
          `Group ${opts.groupId} is not accepting new members (status: ${group.status})`,
        );
      }
    }

    const id = crypto.randomUUID();
    const entry: DownloadEntry = {
      id,
      groupId: opts.groupId ?? null,
      source: opts.source ?? "yt-dlp",
      url: opts.url,
      filename: opts.filename,
      destPath: opts.destPath,
      status: "downloading",
      downloaded: 0,
      total: 0,
      speed: 0,
      percent: 0,
      startedAt: Date.now(),
      ...(opts.meta ? { meta: opts.meta } : {}),
    };

    this.downloads.set(id, entry);

    if (opts.groupId) {
      const group = this.groups.get(opts.groupId)!;
      group.memberIds.push(id);
      this._persist();
      this.emit("update", id, entry);
      this.emit("group:update", group.id, group);
    } else {
      this._persist();
      this.emit("update", id, entry);
    }

    return entry;
  }

  /**
   * Update an external entry's progress fields. Silent no-op when `id` is
   * unknown — by the time a parser line lands, the entry may already have
   * been cancelled, and the caller has no easy way to know.
   *
   * Throttled per-entry to roughly one emit every {@link PROGRESS_THROTTLE_MS},
   * with the first call always firing so subscribers see progress immediately.
   * Does NOT trigger group evaluation; only {@link markExternalComplete}
   * advances the group state machine.
   */
  reportExternalProgress(
    id: string,
    p: { downloaded: number; total: number; speed: number; percent: number },
  ): void {
    const entry = this.downloads.get(id);
    if (!entry) return;

    entry.downloaded = p.downloaded;
    entry.total = p.total;
    entry.speed = p.speed;
    entry.percent = p.percent;
    entry.status = "downloading";

    let bookkeeping = this.externalThrottlers.get(id);
    if (!bookkeeping) {
      bookkeeping = {
        throttler: new ProgressThrottler(PROGRESS_THROTTLE_MS),
        firstProgress: true,
      };
      this.externalThrottlers.set(id, bookkeeping);
    }

    const ticked = bookkeeping.throttler.shouldReport();
    if (bookkeeping.firstProgress || ticked) {
      bookkeeping.firstProgress = false;
      this.emit("update", id, entry);
    } else {
      bookkeeping.firstProgress = false;
    }
    // Note: no _persist() here — see "Persistence policy" comment above.
  }

  /**
   * Mark an external entry complete. If `opts.totalBytes` is supplied AND it
   * exceeds the entry's current total (which can happen when the parser only
   * ever saw 0% or the file size wasn't visible mid-stream), both `total`
   * and `downloaded` are reset to the authoritative byte count. Otherwise
   * `downloaded` snaps to `total` so the progress bar lands at 100%.
   *
   * Triggers group evaluation if this entry belongs to one.
   */
  markExternalComplete(id: string, opts?: { totalBytes?: number }): void {
    const entry = this.downloads.get(id);
    if (!entry) return;

    entry.status = "complete";
    entry.percent = 100;
    entry.speed = 0;
    if (opts?.totalBytes !== undefined && opts.totalBytes > entry.total) {
      entry.total = opts.totalBytes;
      entry.downloaded = opts.totalBytes;
    } else {
      entry.downloaded = entry.total;
    }

    this.externalThrottlers.delete(id);
    this._persist();
    this.emit("update", id, entry);

    if (entry.groupId) {
      void this._evaluateGroup(entry.groupId);
    }
  }

  /**
   * Mark an external entry as errored. Cleans up the throttler bookkeeping
   * and (if the entry belongs to a group) fails the group via the existing
   * private helper.
   */
  markExternalError(id: string, error: string): void {
    const entry = this.downloads.get(id);
    if (!entry) return;

    entry.status = "error";
    entry.error = error;
    entry.speed = 0;

    this.externalThrottlers.delete(id);
    this._persist();
    this.emit("update", id, entry);

    if (entry.groupId) {
      this._failGroup(entry.groupId, `Member ${id} failed: ${error}`);
    }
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
  // Groups (Task 8)
  // -------------------------------------------------------------------------

  /**
   * Create a new download group. Members are attached later via
   * `startManagedDownload({ ..., groupId })`. The optional `postProcessor`
   * runs after every member transitions to `complete`; if omitted, the
   * coordinator falls back to any per-kind processor previously registered
   * via `registerGroupPostProcessor(kind, fn)`.
   */
  createGroup(opts: {
    kind: GroupKind;
    meta?: Record<string, unknown>;
    postProcessor?: GroupPostProcessor;
  }): DownloadGroup {
    const group: DownloadGroup = {
      id: crypto.randomUUID(),
      kind: opts.kind,
      memberIds: [],
      status: "downloading",
      startedAt: Date.now(),
      meta: opts.meta ?? {},
    };
    this.groups.set(group.id, group);
    if (opts.postProcessor) {
      this.postProcessors.set(group.id, opts.postProcessor);
    }
    return group;
  }

  /**
   * Register a post-processor. Pass `{ kind }` for a per-kind default (applies
   * to every group of that kind) or `{ groupId }` for a single group override.
   * Per-group registrations always win over per-kind ones.
   */
  registerGroupPostProcessor(
    target: { kind: GroupKind } | { groupId: string },
    fn: GroupPostProcessor,
  ): void {
    const key = "kind" in target ? target.kind : target.groupId;
    this.postProcessors.set(key, fn);
  }

  getGroup(groupId: string): DownloadGroup | null {
    return this.groups.get(groupId) ?? null;
  }

  /**
   * Linear scan over groups looking for `downloadId` in `memberIds`. Member
   * counts per group are small (≤4 typical for an HF model split) so a
   * dedicated reverse index isn't worth the bookkeeping cost yet.
   */
  findGroupByMember(downloadId: string): DownloadGroup | null {
    for (const group of this.groups.values()) {
      if (group.memberIds.includes(downloadId)) return group;
    }
    return null;
  }

  listGroups(): DownloadGroup[] {
    return Array.from(this.groups.values());
  }

  /**
   * Cancel every member of a group, then mark the group itself as
   * `error`. Emits a single `group:error` (not one per member) — the
   * `cancellingGroups` flag suppresses the per-member fan-out from
   * `cancelDownload`.
   *
   * Returns false if the groupId is unknown.
   */
  async cancelGroup(groupId: string): Promise<boolean> {
    const group = this.groups.get(groupId);
    if (!group) return false;
    if (group.status === "complete" || group.status === "error") {
      return false;
    }

    // Set the suppression flag BEFORE the cancellation loop so each
    // cancelDownload call sees it and skips the per-member group failure.
    this.cancellingGroups.add(groupId);
    try {
      // Iterate over a snapshot — cancelDownload mutates downstream state.
      const memberIds = [...group.memberIds];
      for (const memberId of memberIds) {
        this.cancelDownload(memberId);
      }

      group.status = "error";
      group.error = "Cancelled";
      this.emit("group:error", group.id, group);
    } finally {
      this.cancellingGroups.delete(groupId);
    }
    return true;
  }

  /**
   * Pause every member of a group. Per-member `update` events fire as each
   * member transitions to `"paused"`. The group itself stays in
   * `"downloading"` — pause is a member-level concern, not a group-state
   * transition.
   *
   * Returns false if the groupId is unknown or the group is already terminal.
   */
  pauseGroup(groupId: string): boolean {
    const group = this.groups.get(groupId);
    if (!group) return false;
    if (group.status === "complete" || group.status === "error") {
      return false;
    }
    for (const memberId of [...group.memberIds]) {
      this.pauseDownload(memberId);
    }
    return true;
  }

  /**
   * Resume every paused member of a group. Mirror of pauseGroup — group
   * status is unchanged; per-member `update` events drive the state.
   *
   * Returns false if the groupId is unknown or the group is already terminal.
   */
  resumeGroup(groupId: string): boolean {
    const group = this.groups.get(groupId);
    if (!group) return false;
    if (group.status === "complete" || group.status === "error") {
      return false;
    }
    for (const memberId of [...group.memberIds]) {
      this.resumeDownload(memberId);
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // Group state machine — private
  // -------------------------------------------------------------------------

  /**
   * Drive a group through its terminal transitions when one of its members
   * finishes. Idempotent on already-terminal groups.
   *
   * Event ordering when the LAST member completes:
   *   1. (caller) emit per-member `update` with status === "complete"
   *   2. group → "verifying"; emit `group:update`
   *   3. await postProcessor(group, members)
   *   4. group → "complete"; emit `group:complete`
   * If the processor throws, step 4 is replaced by:
   *   4'. group → "error"; emit `group:error`  (the throw is swallowed —
   *       observable via the event)
   * If a member is missing or errored, the group goes straight to "error".
   */
  private async _evaluateGroup(groupId: string): Promise<void> {
    const group = this.groups.get(groupId);
    if (!group) return;
    if (group.status === "complete" || group.status === "error") return;

    const evalResult = evaluateMembersForCompletion(group, (id) =>
      this.downloads.get(id) ?? null,
    );

    switch (evalResult.kind) {
      case "incomplete":
        return;
      case "missing":
        this._failGroup(groupId, `Member ${evalResult.missingId} removed`);
        return;
      case "errored":
        this._failGroup(groupId, `Member ${evalResult.failedId} failed`);
        return;
      case "ready":
        break;
      default: {
        const _exhaustive: never = evalResult;
        throw new Error(`unhandled evaluation result: ${JSON.stringify(_exhaustive)}`);
      }
    }

    // All members complete → run the post-processor (if any).
    const members = group.memberIds
      .map((id) => this.downloads.get(id))
      .filter((m): m is DownloadEntry => m != null);

    const processor =
      this.postProcessors.get(group.id) ?? this.postProcessors.get(group.kind);

    if (!processor) {
      // No verifying step: skip straight to complete.
      group.status = "complete";
      this.emit("group:complete", group.id, group);
      return;
    }

    group.status = "verifying";
    this.emit("group:update", group.id, group);

    try {
      await processor(group, members);
      // Re-check; cancelGroup may have raced us.
      const stillTracked = this.groups.get(groupId);
      if (!stillTracked || stillTracked.status === "error") return;
      group.status = "complete";
      this.emit("group:complete", group.id, group);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Don't go through _failGroup — we already mutated group.status to
      // "verifying" and want a precise message ordering here.
      const stillTracked = this.groups.get(groupId);
      if (!stillTracked || stillTracked.status === "error") return;
      group.status = "error";
      group.error = message;
      this.emit("group:error", group.id, group);
    }
  }

  /**
   * Transition a group to error and emit `group:error`. No-ops if the group
   * is unknown or already terminal — making this safe to call from multiple
   * member-failure paths without risking a double emit.
   */
  private _failGroup(groupId: string, reason: string): void {
    const group = this.groups.get(groupId);
    if (!group) return;
    if (group.status === "complete" || group.status === "error") return;
    group.status = "error";
    group.error = reason;
    this.emit("group:error", group.id, group);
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
    this.externalThrottlers.clear();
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
    const maxBytes = this.maxBytesOverrides.get(id);
    const throttler = new ProgressThrottler(PROGRESS_THROTTLE_MS);
    this.throttlers.set(id, throttler);
    let firstProgress = true;

    const handle = startEasyDL(
      {
        url: entry.url,
        destPath: entry.destPath,
        extraHeaders,
        factory: this.easydlFactory,
        ...(maxBytes !== undefined ? { maxBytes } : {}),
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
          // Group state machine: now that this member is terminal, decide
          // whether the group as a whole can advance. Fire-and-forget — the
          // post-processor await is observed via group:complete / group:error.
          if (entry.groupId) {
            void this._evaluateGroup(entry.groupId);
          }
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
          if (entry.groupId) {
            this._failGroup(entry.groupId, `Member ${id} failed: ${err.message}`);
          }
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
          if (entry.groupId) {
            this._failGroup(entry.groupId, `Member ${id} failed: ${entry.error}`);
          }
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

  /** Remove leftover chunk files. Matches both EasyDL 0.x format
   *  (`filename.0`, `filename.1`, ...) and EasyDL 1.x format
   *  (`filename.$$0`, `filename.$$1$PART`, ...). The 1.x format was
   *  introduced after the EasyDL upgrade and the original regex
   *  silently stopped catching it, leaking GBs of orphans. */
  private _cleanupChunks(destPath: string): void {
    try {
      // Remove the main file if it exists
      if (existsSync(destPath)) unlinkSync(destPath);

      // Remove chunk files
      const dir = resolve(destPath, "..");
      const base = destPath.split("/").pop() ?? "";
      if (!base) return;

      const files = readdirSync(dir);
      for (const f of files) {
        if (f.startsWith(base + ".") && /\.(?:\$\$\d+(?:\$PART)?|\d+)$/.test(f)) {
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
