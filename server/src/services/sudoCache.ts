/**
 * In-memory sudo password cache.
 *
 * Passwords are stored per-conversation and auto-expire after the TTL
 * defined in config/limits.ts.
 * Passwords are NEVER persisted to disk or sent to the LLM.
 */

import { LIMITS } from "../config/limits.js";

interface CacheEntry {
  password: string;
  timer: ReturnType<typeof setTimeout>;
}

class SudoCache {
  private entries = new Map<string, CacheEntry>();

  get(convId: string): string | null {
    return this.entries.get(convId)?.password ?? null;
  }

  set(convId: string, password: string): void {
    this.clear(convId);
    const timer = setTimeout(() => this.entries.delete(convId), LIMITS.sudoPasswordTtlMs);
    this.entries.set(convId, { password, timer });
  }

  clear(convId: string): void {
    const entry = this.entries.get(convId);
    if (entry) {
      clearTimeout(entry.timer);
      this.entries.delete(convId);
    }
  }

  clearAll(): void {
    for (const [convId] of this.entries) {
      this.clear(convId);
    }
  }

  /** Alias for clearAll — used during graceful shutdown / hot-reload cleanup. */
  destroy(): void {
    this.clearAll();
  }
}

export const sudoCache = new SudoCache();
