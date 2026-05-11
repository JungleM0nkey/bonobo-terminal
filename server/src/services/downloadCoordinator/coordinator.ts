import { EventEmitter } from "events";
import { resolve, basename } from "path";
import {
  loadPersistedEntries,
  saveEntries,
} from "./persistence.js";
import type {
  DownloadCoordinatorEvents,
  DownloadEntry,
  DownloadGroup,
  DownloadSource,
  GroupKind,
  GroupPostProcessor,
} from "./types.js";
import type {
  EasyDLLike,
} from "./transport/easydl.js";
import { validateUrl } from "./urlValidation.js";
import { DownloadStore } from "./downloadStore.js";
import { GroupRegistry } from "./groupRegistry.js";
import { GroupStateMachine } from "./groupStateMachine.js";
import { ManagedDownloadRunner } from "./runners/managedDownload.js";
import {
  ExternalDownloadAdapter,
  type RegisterExternalOptions,
  type ProgressTick,
} from "./runners/externalDownload.js";
import { LifecycleManager, type CoordinatorPersistence } from "./lifecycle.js";
import { awaitTerminalState } from "./awaitTerminalState.js";
import { cleanupChunks } from "./chunkCleanup.js";

// Re-export so existing `import { ... } from ".../coordinator.js"` call sites
// (notably tests that grab UnknownDownloadError, and any module that pulled
// validateUrl directly) keep working without churn.
export { validateUrl } from "./urlValidation.js";
export { UnknownDownloadError } from "./errors.js";
// Re-export the persistence contract so external typings that referenced
// `CoordinatorPersistence` from "./coordinator.js" keep resolving.
export type { CoordinatorPersistence } from "./lifecycle.js";
// Re-export the persist-error snapshot type so callers (e.g. system route)
// can strongly-type the health payload.
export type { PersistErrorSnapshot } from "./lifecycle.js";

const MAX_CONCURRENT = 5;
const PROGRESS_THROTTLE_MS = 500;

/**
 * Chunk cleanup is only safe for the managed easydl transport — it's the
 * only source that owns the on-disk `destPath` *and* a sibling chunk layout.
 * External entries (yt-dlp, gallery-dl, ikllama-updater) write the destination
 * file via a process Bonobo doesn't control, so unlinking it on cancel can
 * race a completed external file and silently delete the user's data. See
 * `2026-05-11-downloadCoordinator-followups.md` F4.
 */
function isManagedSource(source: DownloadSource): boolean {
  return source === "easydl";
}

// ---------------------------------------------------------------------------
// Coordinator config + persistence adapter
// ---------------------------------------------------------------------------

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
   * Production callers leave it unset and a real EasyDl is constructed.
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
  // ---------------------------------------------------------------------------
  // Typed event overloads (F6)
  //
  // EventEmitter's runtime is fine — these overloads only add compile-time
  // type-safety on the event names the coordinator actually emits. Unknown
  // names still resolve to the permissive `unknown[]` signature so callers
  // that intentionally listen for plugin / debug events keep compiling.
  //
  // The overload pattern: typed signatures FIRST, permissive last. TypeScript
  // picks the most-specific overload that matches the call site.
  // ---------------------------------------------------------------------------

  override on<E extends keyof DownloadCoordinatorEvents>(
    event: E,
    listener: (...args: DownloadCoordinatorEvents[E]) => void,
  ): this;
  override on(
    event: string | symbol,
    listener: (...args: unknown[]) => void,
  ): this;
  override on(event: string | symbol, listener: (...args: never[]) => void): this {
    return super.on(event, listener as (...args: unknown[]) => void);
  }

  override off<E extends keyof DownloadCoordinatorEvents>(
    event: E,
    listener: (...args: DownloadCoordinatorEvents[E]) => void,
  ): this;
  override off(
    event: string | symbol,
    listener: (...args: unknown[]) => void,
  ): this;
  override off(event: string | symbol, listener: (...args: never[]) => void): this {
    return super.off(event, listener as (...args: unknown[]) => void);
  }

  override emit<E extends keyof DownloadCoordinatorEvents>(
    event: E,
    ...args: DownloadCoordinatorEvents[E]
  ): boolean;
  override emit(event: string | symbol, ...args: unknown[]): boolean;
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    return super.emit(event, ...args);
  }

  /**
   * Per-id state (entries, transport handles, throttlers, extraHeaders,
   * maxBytes overrides) lives in the store. The coordinator owns the
   * orchestration policy on top — group state machine, transport selection,
   * persistence-failure logging.
   */
  private readonly store: DownloadStore;

  /**
   * Group state + post-processor + cancellation flag. groups + postProcessors
   * are NOT persisted across restarts — member entries reload as
   * status="error" ("Server restarted") and the frontend treats missing
   * groups as failed.
   */
  private readonly groupRegistry: GroupRegistry;

  /** Drives group transitions when members finish or fail. */
  private readonly groupStateMachine: GroupStateMachine;

  /** Owns the 5-callback lifecycle for managed downloads (easydl). */
  private readonly managedRunner: ManagedDownloadRunner;

  /** Owns externally-driven entries (yt-dlp / gallery-dl / ikllama updater). */
  private readonly externalAdapter: ExternalDownloadAdapter;

  /** Owns boot (load + orphan GC) and the crash-safe persist wrapper. */
  private readonly lifecycle: LifecycleManager;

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

    this.lifecycle = new LifecycleManager({
      persistence: this.persistence,
      downloadDir: this.downloadDir,
      skipOrphanCleanup: opts.skipOrphanCleanup,
    });

    this.store = new DownloadStore({
      notify: {
        emitUpdate: (id, entry) => this.emit("update", id, entry),
        emitRemoved: (id) => this.emit("removed", id),
      },
      persist: (entries) => this.lifecycle.persist(entries),
      progressThrottleMs: PROGRESS_THROTTLE_MS,
    });

    this.groupRegistry = new GroupRegistry();
    this.groupStateMachine = new GroupStateMachine(
      this.groupRegistry,
      (id) => this.store.get(id),
      (event, id, group) => this.emit(event, id, group),
    );

    this.managedRunner = new ManagedDownloadRunner({
      store: this.store,
      groupStateMachine: this.groupStateMachine,
      easydlFactory: this.easydlFactory,
    });

    this.externalAdapter = new ExternalDownloadAdapter({
      store: this.store,
      groupRegistry: this.groupRegistry,
      groupStateMachine: this.groupStateMachine,
      emitUpdate: (id, entry) => this.emit("update", id, entry),
      emitGroupUpdate: (groupId, group) => this.emit("group:update", groupId, group),
    });

    this.lifecycle.boot(this.store);
  }

  // -------------------------------------------------------------------------
  // Reads — working
  // -------------------------------------------------------------------------

  /** The directory where managed downloads land. Transport modules use this. */
  get dir(): string {
    return this.downloadDir;
  }

  listDownloads(): DownloadEntry[] {
    return this.store.list();
  }

  getDownload(id: string): DownloadEntry | null {
    return this.store.get(id);
  }

  /**
   * Read the last persist failure observed since process start, or null if
   * no failure has happened. Surfaces disk-full / permission-denied issues
   * that the crash-safe persist wrapper would otherwise only emit as a
   * warn-log line. Compared `at` to wall-clock time to judge staleness.
   */
  getLastPersistError() {
    return this.lifecycle.getLastPersistError();
  }

  // -------------------------------------------------------------------------
  // Managed downloads — EasyDL transport (Task 5)
  // -------------------------------------------------------------------------

  /** Start a new managed download. Returns the entry immediately. */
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
    if (this.store.activeHandleCount >= MAX_CONCURRENT) {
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
      const group = this.groupRegistry.get(opts.groupId);
      if (!group) {
        throw new Error(`Unknown group: ${opts.groupId}`);
      }
      if (group.status !== "downloading") {
        // A terminal group cannot accept new members.
        throw new Error(`Group ${opts.groupId} is not accepting new members (status: ${group.status})`);
      }
      this.groupRegistry.addMember(opts.groupId, id);
    }

    this.store.insert(entry, {
      extraHeaders: opts.extraHeaders,
      maxBytes: opts.maxBytes,
    });

    if (opts.groupId) {
      const group = this.groupRegistry.get(opts.groupId)!;
      this.emit("group:update", group.id, group);
    }

    this.managedRunner.start(id, entry);

    return entry;
  }

  // -------------------------------------------------------------------------
  // Pause / resume — Task 5
  // -------------------------------------------------------------------------

  /** Pause an active download. Only acts when status === "downloading". */
  pauseDownload(id: string): DownloadEntry | null {
    const entry = this.store.get(id);
    if (!entry) return null;
    if (entry.status !== "downloading") return entry;

    this.store.releaseTransport(id);
    return this.store.transition(id, { status: "paused", speed: 0 });
  }

  /** Resume a paused download. EasyDL auto-detects existing chunks. */
  resumeDownload(id: string): DownloadEntry | null {
    const entry = this.store.get(id);
    if (!entry) return null;
    if (entry.status !== "paused") return entry;

    const updated = this.store.transition(id, { status: "queued" });
    if (updated) {
      this.managedRunner.start(id, updated);
    }
    return updated;
  }

  // -------------------------------------------------------------------------
  // Cancellation — working + transport teardown (Task 5)
  // -------------------------------------------------------------------------

  /**
   * Remove a download from the map and emit "removed".
   * Also tears down the active transport handle and cleans up chunk files.
   */
  cancelDownload(id: string): boolean {
    const entry = this.store.get(id);
    if (!entry) return false;

    const owningGroupId = entry.groupId;
    this.store.releaseTransport(id);
    if (isManagedSource(entry.source)) {
      cleanupChunks(entry.destPath);
    }
    this.store.evict(id);

    // If this member belonged to a group AND the group isn't already being
    // torn down by cancelGroup(), fail the group. Mid-flight cancellation of
    // one member breaks the group's "all members complete" invariant.
    if (owningGroupId && !this.groupRegistry.isCancelling(owningGroupId)) {
      this.groupStateMachine.fail(owningGroupId, `Member ${id} cancelled`);
    }
    return true;
  }

  /** Cancel all known downloads. Returns number of entries removed. */
  cancelAll(): number {
    // Snapshot first — releaseTransport / cleanupChunks need entry data, and
    // evictAll will wipe the store after.
    const entries = this.store.list();
    // Single pass: collect owning groups AND tear down transports + chunks.
    // Smell 3.10 fix: pre-Phase-3 cancelAll left owning groups stuck in
    // "downloading" forever; now it fails them through the state machine
    // (after evictAll so the emit ordering matches cancelDownload).
    const owningGroupIds = new Set<string>();
    for (const entry of entries) {
      if (entry.groupId) owningGroupIds.add(entry.groupId);
      this.store.releaseTransport(entry.id);
      if (isManagedSource(entry.source)) {
        cleanupChunks(entry.destPath);
      }
    }
    const count = this.store.evictAll().length;
    for (const groupId of owningGroupIds) {
      // Mirror cancelDownload: never re-fire `group:error` while cancelGroup
      // owns the emit. cancelAll is rarely racing cancelGroup in practice,
      // but the suppression flag is the canonical guard.
      if (this.groupRegistry.isCancelling(groupId)) continue;
      this.groupStateMachine.fail(groupId, "All downloads cancelled");
    }
    return count;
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
    this.store.insert(entry);
    this.emit("update", id, entry);
    return entry;
  }

  // -------------------------------------------------------------------------
  // External downloads (Task 14) — entries driven by an external process
  // (yt-dlp, gallery-dl, ...) where progress is parsed from stdout instead
  // of being emitted by a managed transport. See ExternalDownloadAdapter for
  // persistence + throttle semantics.
  // -------------------------------------------------------------------------

  registerExternal(opts: RegisterExternalOptions): DownloadEntry {
    return this.externalAdapter.register(opts);
  }

  reportExternalProgress(id: string, p: ProgressTick): void {
    this.externalAdapter.reportProgress(id, p);
  }

  markExternalComplete(id: string, opts?: { totalBytes?: number }): void {
    this.externalAdapter.markComplete(id, opts);
  }

  markExternalError(id: string, error: string): void {
    this.externalAdapter.markError(id, error);
  }

  // -------------------------------------------------------------------------
  // Wait helper (Task 7)
  // -------------------------------------------------------------------------

  /**
   * Resolve when `id`'s entry reaches a terminal state. See
   * {@link awaitTerminalState} for the full contract.
   */
  waitForCompletion(
    id: string,
    opts?: { signal?: AbortSignal },
  ): Promise<DownloadEntry> {
    return awaitTerminalState(
      {
        get: (downloadId) => this.store.get(downloadId),
        cancelDownload: (downloadId) => this.cancelDownload(downloadId),
        emitter: this,
      },
      id,
      opts?.signal,
    );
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
    return this.groupRegistry.create(opts);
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
    this.groupRegistry.registerPostProcessor(target, fn);
  }

  getGroup(groupId: string): DownloadGroup | null {
    return this.groupRegistry.get(groupId);
  }

  /**
   * Linear scan over groups looking for `downloadId` in `memberIds`. Member
   * counts per group are small (≤4 typical for an HF model split) so a
   * dedicated reverse index isn't worth the bookkeeping cost yet.
   */
  findGroupByMember(downloadId: string): DownloadGroup | null {
    return this.groupRegistry.findByMember(downloadId);
  }

  listGroups(): DownloadGroup[] {
    return this.groupRegistry.list();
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
    const group = this.groupRegistry.get(groupId);
    if (!group) return false;
    if (group.status === "complete" || group.status === "error") {
      return false;
    }

    // Set the suppression flag BEFORE the cancellation loop so each
    // cancelDownload call sees it and skips the per-member group failure.
    this.groupRegistry.markCancelling(groupId);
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
      this.groupRegistry.unmarkCancelling(groupId);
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
    const group = this.groupRegistry.get(groupId);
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
    const group = this.groupRegistry.get(groupId);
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
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Graceful shutdown: tears down active transport handles, then clears state. */
  destroy(): void {
    this.store.clear();
    this.groupRegistry.clear();
    this.removeAllListeners();
  }
}

// Singleton — callers can import this directly. NOTE: constructing the
// singleton runs lifecycle.boot() at module import time (file read +
// orphan GC), so any module that just needs the types should import them
// from "./types.js" or "./index.js" rather than reaching into coordinator.js.
export const downloadCoordinator = new DownloadCoordinator();
