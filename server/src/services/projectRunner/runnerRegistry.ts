import { randomBytes } from "crypto";
import { EventEmitter } from "events";
import { createLogBuffer, type LogBuffer } from "./logBuffer.js";
import type { Suggestion } from "./exitCodeScanner.js";

// ---------------------------------------------------------------------------
// Inline ULID (same pattern as runnerStore.ts) — keeps the dep surface flat.
// ---------------------------------------------------------------------------
const ULID_ENC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function ulid(): string {
  const now = Date.now();
  let t = now, ts = "";
  for (let i = 0; i < 10; i++) { ts = ULID_ENC[t & 0x1f] + ts; t = Math.floor(t / 32); }
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let buf = 0n;
  for (let i = 0; i < 10; i++) buf = (buf << 8n) | BigInt(bytes[i]);
  let rs = "";
  for (let i = 0; i < 16; i++) { rs = ULID_ENC[Number(buf & 0x1fn)] + rs; buf >>= 5n; }
  return ts + rs;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RunnerStatus = "starting" | "running" | "exited" | "crashed";

export interface RunnerHandle {
  rid: string;
  configId: string;
  /** PID of the setsid wrapper (= process group leader). Use -setsidPid with kill to signal the whole group. */
  setsidPid: number;
  port: number;
  startedAt: number;
  status: RunnerStatus;
  exitCode?: number;
  errorReason?: string;
  logBuffer: LogBuffer;
  /** Child process control handle. */
  child: { kill: (sig: string | number) => void; exited: Promise<number> };
  /** Unforgeable token for preview proxying. */
  previewToken: string;
  /** Internal: set by markStopping() so markExited() takes the "exited" branch even for SIGTERM-fast exits. */
  stopping?: boolean;
  /**
   * Per-runner missing-dependency suggestions emitted by `exitCodeScanner`.
   * Appended on detection; consumed by the SSE `/logs` route. Subscribe via
   * `suggestionEvents.on("suggestion", cb)` for push delivery.
   */
  suggestions: Suggestion[];
  /** Emits `"suggestion"` with the just-pushed Suggestion. */
  suggestionEvents: EventEmitter;
}

export interface RunnerRegistry {
  register: (init: Omit<RunnerHandle, "rid" | "startedAt" | "status" | "logBuffer" | "previewToken" | "suggestions" | "suggestionEvents">) => RunnerHandle;
  get: (rid: string) => RunnerHandle | null;
  listAll: () => RunnerHandle[];
  listForConfig: (configId: string) => RunnerHandle[];
  markRunning: (rid: string) => void;
  markExited: (rid: string, code: number) => void;
  markCrashed: (rid: string, reason: string, code?: number) => void;
  markStopping: (rid: string) => void;
  unregister: (rid: string) => void;
  waitForStatus: (rid: string, target: RunnerStatus, timeoutMs: number) => Promise<void>;
  shutdownAll: () => Promise<void>;
}

export interface RegistryOpts {
  maxConcurrent: number;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createRunnerRegistry(opts: RegistryOpts): RunnerRegistry {
  const map = new Map<string, RunnerHandle>();
  // Per-rid watcher sets for waitForStatus().
  const watchers = new Map<string, Set<(h: RunnerHandle) => void>>();

  function notify(rid: string): void {
    const h = map.get(rid);
    if (!h) return;
    watchers.get(rid)?.forEach(w => w(h));
  }

  return {
    register(init) {
      if (map.size >= opts.maxConcurrent) {
        throw new Error(`Runner cap reached (${opts.maxConcurrent})`);
      }
      const rid = ulid();
      const handle: RunnerHandle = {
        ...init,
        rid,
        startedAt: Date.now(),
        status: "starting",
        logBuffer: createLogBuffer(),
        previewToken: randomBytes(32).toString("hex"),
        suggestions: [],
        suggestionEvents: new EventEmitter(),
      };
      map.set(rid, handle);
      return handle;
    },

    get(rid) {
      return map.get(rid) ?? null;
    },

    listAll() {
      return Array.from(map.values());
    },

    listForConfig(configId) {
      return Array.from(map.values()).filter(h => h.configId === configId);
    },

    markRunning(rid) {
      const h = map.get(rid);
      if (!h) return;
      // Terminal-state guard: don't resurrect a process that already exited/crashed
      // (TOCTOU between TCP probe success and the .then(markRunning)).
      if (h.status === "exited" || h.status === "crashed") return;
      h.status = "running";
      notify(rid);
    },

    markExited(rid, code) {
      const h = map.get(rid);
      if (!h) return;
      // Terminal-state guard: preserve the first terminal classification
      // (e.g. markCrashed("did-not-bind") followed by a SIGTERM-induced exit).
      if (h.status === "exited" || h.status === "crashed") return;
      const ageMs = Date.now() - h.startedAt;
      // Stop-requested exits always classify as "exited" regardless of age/code.
      if (h.stopping) {
        h.status = "exited";
      } else if (code !== 0 && ageMs < 10_000) {
        // Treat non-zero exit within 10s of start as a crash (fast-fail heuristic).
        h.status = "crashed";
        h.errorReason ??= `exit ${code} within 10s`;
      } else {
        h.status = "exited";
      }
      h.exitCode = code;
      notify(rid);
    },

    markCrashed(rid, reason, code) {
      const h = map.get(rid);
      if (!h) return;
      h.status = "crashed";
      h.errorReason = reason;
      if (code !== undefined) h.exitCode = code;
      notify(rid);
    },

    markStopping(rid) {
      const h = map.get(rid);
      if (!h) return;
      h.stopping = true;
    },

    unregister(rid) {
      map.delete(rid);
      watchers.delete(rid);
    },

    waitForStatus(rid, target, timeoutMs) {
      return new Promise<void>((resolve, reject) => {
        const h = map.get(rid);
        if (!h) return reject(new Error(`unknown rid ${rid}`));

        // Already in the target or a terminal state.
        if (h.status === target) return resolve();
        if (h.status === "exited" || h.status === "crashed") {
          return h.status === target
            ? resolve()
            : reject(new Error(`terminal state ${h.status}, wanted ${target}`));
        }

        const set = watchers.get(rid) ?? new Set<(h: RunnerHandle) => void>();
        watchers.set(rid, set);

        const timer = setTimeout(() => {
          set.delete(cb);
          reject(new Error(`timeout waiting for ${target} on ${rid}`));
        }, timeoutMs);

        const cb = (h2: RunnerHandle) => {
          if (h2.status === target) {
            clearTimeout(timer);
            set.delete(cb);
            resolve();
          } else if (h2.status === "exited" || h2.status === "crashed") {
            clearTimeout(timer);
            set.delete(cb);
            if (h2.status === target) {
              resolve();
            } else {
              reject(new Error(`unwanted terminal state ${h2.status}, wanted ${target}`));
            }
          }
        };
        set.add(cb);
      });
    },

    async shutdownAll() {
      // Send SIGTERM to every process group leader.
      for (const h of map.values()) {
        h.stopping = true;
        try { process.kill(-h.setsidPid, "SIGTERM"); } catch { /* already gone */ }
      }
      // Give processes a brief grace period.
      await Bun.sleep(500);
      // Escalate to SIGKILL for anything still alive.
      for (const h of map.values()) {
        try { process.kill(-h.setsidPid, "SIGKILL"); } catch { /* already gone */ }
      }
      map.clear();
      watchers.clear();
    },
  };
}
