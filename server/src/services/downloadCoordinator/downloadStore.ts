/**
 * DownloadStore — centralizes all per-download-id state the coordinator
 * previously juggled across six parallel Maps.
 *
 * Owning everything in one place means:
 *   - inserts / evictions touch every side-table atomically
 *   - the coordinator stops being able to forget a map on a new lifecycle path
 *   - `emit("update" | "removed")` flows through a single notifier so event
 *     ordering is impossible to get wrong from the outside
 *
 * The store does NOT know about:
 *   - download groups (those live on the coordinator / future GroupRegistry)
 *   - filesystem chunk cleanup (coordinator owns that)
 *   - URL validation, retry policy, transport selection
 *
 * It DOES own:
 *   - the canonical `DownloadEntry` map
 *   - active transport handles
 *   - per-id ProgressThrottlers (managed + external paths share one map now)
 *   - per-id extraHeaders + maxBytes overrides (used to reconstruct transports
 *     on resume)
 *   - persistence — calls back into the injected `persist` adapter whenever
 *     the durable state changes
 */

import type { DownloadEntry } from "./types.js";
import { ProgressThrottler } from "./progressThrottler.js";
import type { TransportHandle } from "./transport/easydl.js";

/**
 * Cap on the number of terminal-state (`complete` / `error`) entries retained
 * in the store. When a new entry enters a terminal state and the cap would be
 * exceeded, the oldest terminal entry (FIFO order of terminal-transition) is
 * evicted. Active (`downloading` / `verifying`) entries never count against
 * the cap. Phase C4 — prevents `downloads.json` from growing unbounded.
 */
export const MAX_TERMINAL_ENTRIES = 100;

/**
 * Side-channel for the coordinator to receive store events. We inject this
 * instead of having the store extend EventEmitter directly so the coordinator
 * stays the sole public emitter — subscribers only ever attach to one object.
 */
export interface DownloadStoreNotifier {
  emitUpdate: (id: string, entry: DownloadEntry) => void;
  emitRemoved: (id: string) => void;
}

export interface DownloadStoreOptions {
  notify: DownloadStoreNotifier;
  /** Persistence adapter — called whenever durable state changes. */
  persist: (entries: DownloadEntry[]) => void;
  /** Throttle window for progress emits (managed + external alike). */
  progressThrottleMs: number;
}

export interface InsertOptions {
  extraHeaders?: Record<string, string>;
  maxBytes?: number;
}

export interface TransitionOptions {
  /** Persist after the mutation. Defaults to true. */
  persist?: boolean;
  /** Emit "update" after the mutation. Defaults to true. */
  emit?: boolean;
}

export class DownloadStore {
  private downloads = new Map<string, DownloadEntry>();
  private handles = new Map<string, TransportHandle>();
  private throttlers = new Map<string, ProgressThrottler>();
  private extraHeaders = new Map<string, Record<string, string>>();
  private maxBytesOverrides = new Map<string, number>();
  /**
   * Insertion-ordered set of ids that are currently in a terminal state. LRU
   * eviction in {@link enforceTerminalCap} pops from the front. We keep this
   * as a separate Set rather than scanning `downloads` so eviction is O(1)
   * amortized even with thousands of historical entries.
   */
  private terminalOrder = new Set<string>();

  constructor(private readonly opts: DownloadStoreOptions) {}

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  get size(): number {
    return this.downloads.size;
  }

  get activeHandleCount(): number {
    return this.handles.size;
  }

  has(id: string): boolean {
    return this.downloads.has(id);
  }

  get(id: string): DownloadEntry | null {
    return this.downloads.get(id) ?? null;
  }

  list(): DownloadEntry[] {
    return Array.from(this.downloads.values());
  }

  getExtraHeaders(id: string): Record<string, string> | undefined {
    return this.extraHeaders.get(id);
  }

  getMaxBytes(id: string): number | undefined {
    return this.maxBytesOverrides.get(id);
  }

  // -------------------------------------------------------------------------
  // Mutations — entry lifecycle
  // -------------------------------------------------------------------------

  /**
   * Insert a fresh entry into the store and persist. Side-tables
   * (extraHeaders, maxBytes) are wired in atomically so a half-attached
   * entry can never exist.
   */
  insert(entry: DownloadEntry, opts: InsertOptions = {}): void {
    this.downloads.set(entry.id, entry);
    if (opts.extraHeaders && Object.keys(opts.extraHeaders).length > 0) {
      this.extraHeaders.set(entry.id, opts.extraHeaders);
    }
    if (opts.maxBytes !== undefined) {
      this.maxBytesOverrides.set(entry.id, opts.maxBytes);
    }
    if (entry.status === "complete" || entry.status === "error") {
      this.terminalOrder.add(entry.id);
      this.enforceTerminalCap();
    }
    this.persist();
  }

  /**
   * Insert an entry loaded from disk. Skips persistence (the source of truth
   * is what we just read) and emits no events (boot is not a state change
   * observers should react to).
   */
  insertFromDisk(entry: DownloadEntry): void {
    this.downloads.set(entry.id, entry);
    if (entry.status === "complete" || entry.status === "error") {
      // Boot-time terminal entries enter the LRU at insertion order; the
      // cap is enforced once persistence boot is done. We do NOT call
      // enforceTerminalCap here because the boot loader will call it via
      // {@link applyTerminalCapAfterBoot} after all entries are loaded.
      this.terminalOrder.add(entry.id);
    }
  }

  /**
   * Phase C4 — public hook for the boot lifecycle to enforce the terminal
   * cap after all `insertFromDisk` calls. Caller is responsible for calling
   * this once, AFTER persistence is loaded. Returns the number of entries
   * evicted (for telemetry / log lines).
   */
  applyTerminalCapAfterBoot(): number {
    const before = this.terminalOrder.size;
    this.enforceTerminalCap();
    const after = this.terminalOrder.size;
    return Math.max(0, before - after);
  }

  /**
   * Apply a partial patch to an existing entry. By default persists and
   * emits "update"; both can be suppressed for tight in-flight loops that
   * batch their notifications.
   *
   * Returns the patched entry, or null if the id is unknown.
   */
  transition(
    id: string,
    patch: Partial<DownloadEntry>,
    opts: TransitionOptions = {},
  ): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry) return null;
    const prevStatus = entry.status;
    Object.assign(entry, patch);
    const nowTerminal = entry.status === "complete" || entry.status === "error";
    const wasTerminal = prevStatus === "complete" || prevStatus === "error";
    if (nowTerminal && !wasTerminal) {
      // Fresh transition into terminal state — track for LRU eviction.
      this.terminalOrder.add(id);
      this.enforceTerminalCap();
    } else if (!nowTerminal && wasTerminal) {
      // Resume / re-open path — drop from the LRU set.
      this.terminalOrder.delete(id);
    } else if (nowTerminal) {
      // Re-touch existing terminal entry: bump to most-recently-used by
      // re-adding so it sits at the end of the insertion order.
      this.terminalOrder.delete(id);
      this.terminalOrder.add(id);
    }
    if (opts.persist !== false) this.persist();
    if (opts.emit !== false) this.opts.notify.emitUpdate(id, entry);
    return entry;
  }

  // -------------------------------------------------------------------------
  // Transport handles + throttlers
  // -------------------------------------------------------------------------

  attachHandle(id: string, handle: TransportHandle): void {
    this.handles.set(id, handle);
  }

  /**
   * Cancel the active transport handle (if any) and drop the per-id throttler.
   * Idempotent. The entry itself is untouched. Use this on the user-cancel /
   * pause paths where we genuinely want to stop the transport.
   */
  releaseTransport(id: string): void {
    const handle = this.handles.get(id);
    if (handle) {
      try {
        handle.cancel();
      } catch {
        // best effort — transport teardown errors are not actionable here
      }
      this.handles.delete(id);
    }
    this.throttlers.delete(id);
  }

  /**
   * Drop the handle reference + throttler WITHOUT calling `handle.cancel()`.
   * Use this on the terminal callback paths (onComplete / onError /
   * onSizeLimitExceeded) where the transport has already finished naturally
   * and calling `cancel()` would invoke a redundant `destroy()` after the
   * transport's own teardown. Idempotent.
   */
  detachHandle(id: string): void {
    this.handles.delete(id);
    this.throttlers.delete(id);
  }

  /**
   * Get-or-create the progress throttler for an id. ProgressThrottler returns
   * true on the very first call, so callers don't need a separate
   * `firstProgress` flag — the throttler handles both initial emit and
   * subsequent throttling uniformly.
   */
  getOrCreateThrottler(id: string): ProgressThrottler {
    let t = this.throttlers.get(id);
    if (!t) {
      t = new ProgressThrottler(this.opts.progressThrottleMs);
      this.throttlers.set(id, t);
    }
    return t;
  }

  // -------------------------------------------------------------------------
  // Eviction
  // -------------------------------------------------------------------------

  /**
   * Remove an entry and all its side tables. Persists and emits "removed".
   * Caller is responsible for transport release + filesystem cleanup BEFORE
   * calling evict, so subscribers to "removed" never see a half-disposed
   * download.
   *
   * Returns the removed entry, or null if the id was unknown.
   */
  evict(id: string): DownloadEntry | null {
    const entry = this.downloads.get(id);
    if (!entry) return null;
    this.downloads.delete(id);
    this.extraHeaders.delete(id);
    this.maxBytesOverrides.delete(id);
    this.terminalOrder.delete(id);
    this.persist();
    this.opts.notify.emitRemoved(id);
    return entry;
  }

  /**
   * Evict every tracked download. Persists once at the end. Returns the
   * snapshot of ids that were removed.
   *
   * Caller is responsible for transport release + filesystem cleanup per id
   * BEFORE calling, matching the contract of {@link evict}.
   */
  evictAll(): string[] {
    const ids = Array.from(this.downloads.keys());
    for (const id of ids) {
      this.downloads.delete(id);
      this.extraHeaders.delete(id);
      this.maxBytesOverrides.delete(id);
      this.opts.notify.emitRemoved(id);
    }
    this.terminalOrder.clear();
    this.persist();
    return ids;
  }

  /**
   * Hard teardown for destroy(): cancels every transport handle, drops every
   * map, but does NOT persist or emit. The owning coordinator typically calls
   * removeAllListeners() right after.
   */
  clear(): void {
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
    this.maxBytesOverrides.clear();
    this.downloads.clear();
    this.terminalOrder.clear();
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  /**
   * Snapshot the durable state and hand it to the persistence adapter. Speed
   * is intentionally zeroed — it's a transient field that has no meaning
   * after a reload. Private — every mutator on the store calls this through
   * the internal pipeline; external callers should not need to invoke it.
   */
  private persist(): void {
    const entries = Array.from(this.downloads.values()).map((e) => ({
      ...e,
      speed: 0,
    }));
    this.opts.persist(entries);
  }

  /**
   * Phase C4 — drop the oldest terminal entries until the count is at or
   * below {@link MAX_TERMINAL_ENTRIES}. Called from {@link transition} after
   * a fresh terminal transition. Eviction emits "removed" for each dropped
   * id and tears down side tables but does NOT persist per drop — the
   * caller's `transition()` will persist exactly once after this returns.
   */
  private enforceTerminalCap(): void {
    while (this.terminalOrder.size > MAX_TERMINAL_ENTRIES) {
      const oldest = this.terminalOrder.values().next().value as string | undefined;
      if (!oldest) break;
      this.terminalOrder.delete(oldest);
      const e = this.downloads.get(oldest);
      if (!e) continue;
      this.downloads.delete(oldest);
      this.extraHeaders.delete(oldest);
      this.maxBytesOverrides.delete(oldest);
      this.opts.notify.emitRemoved(oldest);
    }
  }
}
