/**
 * round/readCache.ts (Phase B1 + B3, 2026-05-13)
 *
 * Per-request cache of file-read results. Lives on the RoundStateStore so
 * each new user prompt starts with a fresh cache — genuinely-fresh reads on
 * a new turn are never blocked.
 *
 * Behaviour:
 *   - First read of a path: cache populated with mtime + size + first-seen round.
 *   - Subsequent reads of the same path with unchanged mtime: a corrective
 *     receipt string is returned in place of the file bytes.
 *   - If mtime changed (model wrote to the file between reads), the cache
 *     entry is evicted and the read goes through.
 *
 * Receipts are intentionally directive — the model should stop reading and
 * act on what's already in context.
 */

interface ReadCacheEntry {
  mtimeMs: number;
  byteCount: number;
  lineCount: number;
  firstSeenRound: number;
}

export class ReadCache {
  private entries = new Map<string, ReadCacheEntry>();

  /**
   * Check whether `canonicalPath` is cached AND its mtime is unchanged.
   * Returns a receipt string on hit, or null on miss / invalidation.
   *
   * `lineRange` is included verbatim in the receipt when provided (B3).
   */
  getReceiptIfCached(
    canonicalPath: string,
    currentMtimeMs: number,
    currentRound: number,
    lineRange?: { start: number; end: number },
  ): string | null {
    const entry = this.entries.get(canonicalPath);
    if (!entry) return null;
    if (entry.mtimeMs !== currentMtimeMs) {
      // File changed on disk since we last read it; the cached size/line
      // count would be misleading. Drop the entry so the next read freshens it.
      this.entries.delete(canonicalPath);
      return null;
    }
    return this.formatReceipt(canonicalPath, entry, currentRound, lineRange);
  }

  /**
   * Record a successful read. No-op when the path is already cached so the
   * "first-seen round" stays stable across re-reads that bypassed the cache
   * (shouldn't happen, but defensive).
   */
  record(
    canonicalPath: string,
    mtimeMs: number,
    byteCount: number,
    lineCount: number,
    firstSeenRound: number,
  ): void {
    if (this.entries.has(canonicalPath)) return;
    this.entries.set(canonicalPath, { mtimeMs, byteCount, lineCount, firstSeenRound });
  }

  /** Explicit eviction. Called after a write_file succeeds for that path. */
  invalidate(canonicalPath: string): void {
    this.entries.delete(canonicalPath);
  }

  /** Test-only / telemetry: how many paths are currently tracked. */
  size(): number {
    return this.entries.size;
  }

  private formatReceipt(
    path: string,
    entry: ReadCacheEntry,
    _currentRound: number,
    lineRange?: { start: number; end: number },
  ): string {
    if (lineRange) {
      return (
        `[DUPLICATE READ] ${path} (lines ${lineRange.start}–${lineRange.end}) — ` +
        `file already read in round ${entry.firstSeenRound} ` +
        `(${entry.lineCount} lines, ${entry.byteCount} bytes). ` +
        `Use the content already in your context; pagination is unnecessary ` +
        `for files under 2000 lines.`
      );
    }
    return (
      `[DUPLICATE READ] ${path} was read in round ${entry.firstSeenRound} ` +
      `(${entry.lineCount} lines, ${entry.byteCount} bytes). ` +
      `File is unchanged on disk (mtime unchanged). The content is already ` +
      `in your context above. If you genuinely need to re-read, modify the ` +
      `file first or call search_tool_results. Otherwise: stop reading and ` +
      `act on what you already have.`
    );
  }
}
