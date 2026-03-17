/**
 * ik_llama.cpp process manager — spawn, monitor, and control the LLM server.
 *
 * Manages a single llama-server subprocess with health-check polling.
 * Emits "status" events for SSE subscribers.
 *
 * Safety mechanisms:
 * - Async operation lock prevents concurrent start/stop/swap/restart calls.
 * - Port guard kills stale processes on the configured port before spawning.
 */

import type { Subprocess } from "bun";
import { EventEmitter } from "node:events";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { LLM_BASE_URL } from "./llmService.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import {
  MODEL_PRESETS,
  ALL_PRESETS,
  DEFAULT_PRESET_ID,
  findPreset,
  presetToArgs,
  generateRouterPresetIni,
  routerModeArgs,
  type ModelPreset,
} from "../config/modelPresets.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { ensurePortFree, killByPort } from "./portGuard.js";
import { HealthMonitor } from "./llamaHealthMonitor.js";

export type LlamaStatus = "stopped" | "starting" | "running" | "stopping" | "error";

export interface LlamaConfig {
  binary: string;
  model: string;
  port: number;
  extraArgs: string[];
  activePresetId: string | null;
  /** When true, llama-server runs in router mode (multi-model, no restart for swap). */
  routerMode: boolean;
}

export interface LlamaStatusPayload {
  status: LlamaStatus;
  pid: number | null;
  error?: string;
}

const STOP_TIMEOUT_MS = 5000;
/** Max time for an entire swap (stop + start) before force-aborting. */
const SWAP_TIMEOUT_MS = 90_000;
/** GPU memory cooldown after killing a process (ms). */
const GPU_COOLDOWN_MS = 5000;
/** Cooldown before auto-restarting after a crash (ms). */
const AUTO_RESTART_COOLDOWN_MS = 3000;
/** Minimum uptime (ms) before auto-restart is allowed (prevents restart loops). */
const AUTO_RESTART_MIN_UPTIME_MS = 10_000;

class LlamaManagerImpl extends EventEmitter {
  private proc: Subprocess | null = null;
  private _status: LlamaStatus = "stopped";
  private _error: string | null = null;
  private startedAt: number = 0;
  private _supportsNativeTools: boolean | null = null;
  private _nativeToolsCheck: Promise<boolean> | null = null;

  /** True when an auto-restart is scheduled but hasn't fired yet. */
  private _autoRestartPending = false;

  /** Async mutex — serialises start/stop/swap/restart to prevent races. */
  private _opLock: Promise<void> = Promise.resolve();

  /** When true, chatOrchestrator should reject new requests (503 + Retry-After). */
  private _draining = false;

  /** Extracted health-check lifecycle (interval, backoff, frozen-process detection). */
  private readonly healthMonitor: HealthMonitor;

  private readonly config: LlamaConfig;

  constructor() {
    super();
    const url = new URL(LLM_BASE_URL);
    // SNAP_REAL_HOME gives the real home when Bun runs inside a snap container
    const home = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

    const envExtraArgs = process.env.LLAMA_EXTRA_ARGS;

    const managedBinary = join(
      process.env.LLAMA_BINARIES_DIR ?? join(home, ".bonobo/binaries/ik_llama"),
      "current/llama-server",
    );
    const binary = process.env.LLAMA_BINARY
      ?? (existsSync(managedBinary) ? managedBinary : join(home, "ik_llama.cpp/build/bin/llama-server"));
    const port = parseInt(url.port, 10) || 8080;
    if (port < 1 || port > 65535) {
      throw new Error(`Invalid LLM port: ${port}. Must be between 1 and 65535.`);
    }
    const routerMode = process.env.LLAMA_ROUTER_MODE === "1" || process.env.LLAMA_ROUTER_MODE === "true";

    // When LLAMA_EXTRA_ARGS is set, honour it as-is (backward compatibility).
    // Otherwise derive optimised flags from the default model preset.
    if (envExtraArgs) {
      this.config = {
        binary,
        model: process.env.LLAMA_MODEL ?? join(home, "models/Qwen3.5-9B-Q8_0.gguf"),
        port,
        extraArgs: envExtraArgs.split(/\s+/).filter(Boolean),
        activePresetId: null,
        routerMode: false,
      };
    } else {
      const defaultPreset = findPreset(DEFAULT_PRESET_ID)!;
      this.config = {
        binary,
        model: process.env.LLAMA_MODEL ?? defaultPreset.modelPath,
        port,
        extraArgs: presetToArgs(defaultPreset),
        activePresetId: DEFAULT_PRESET_ID,
        routerMode,
      };
    }

    // Wire up health monitor with callbacks into manager state
    this.healthMonitor = new HealthMonitor({
      onStatusChange: (status, error) => {
        if (error) this._error = error;
        this.setStatus(status);
      },
      onRestartNeeded: () => {
        this.restart().catch((err) =>
          console.error("[llama] auto-restart failed:", getErrorMessage(err)),
        );
      },
      getStatus: () => this._status as "starting" | "running" | "error" | "stopped",
      getStartedAt: () => this.startedAt,
      hasProcessExited: () => !!(this.proc && this.proc.exitCode !== null),
      getProcessExitCode: () => this.proc?.exitCode ?? null,
    });
  }

  get status(): LlamaStatus {
    return this._status;
  }

  get pid(): number | null {
    return this.proc?.pid ?? null;
  }

  get error(): string | null {
    return this._error;
  }

  getConfig(): LlamaConfig {
    return { ...this.config };
  }

  getPresets(): ModelPreset[] {
    return ALL_PRESETS;
  }

  /** Whether the server is draining (rejecting new requests before binary swap). */
  get draining(): boolean {
    return this._draining;
  }

  /** True when an auto-restart has been scheduled and hasn't completed yet. */
  get autoRestartPending(): boolean {
    return this._autoRestartPending;
  }

  // --- Request activity tracking (delegated to HealthMonitor) ---

  /** Called by chatOrchestrator when a local LLM request starts streaming. */
  markRequestStart(): void {
    this.healthMonitor.markRequestStart();
  }

  /** Called by chatOrchestrator when a local LLM request finishes (success or error). */
  markRequestEnd(): void {
    this.healthMonitor.markRequestEnd();
  }

  /** Called by chatOrchestrator on every SSE chunk received from the LLM. */
  markChunkReceived(): void {
    this.healthMonitor.markChunkReceived();
  }

  /** Set draining flag. Called by the updater before/after binary swap. */
  setDraining(value: boolean): void {
    this._draining = value;
    if (value) {
      console.log("[llama] entering drain mode — new requests will be rejected");
    } else {
      console.log("[llama] drain mode cleared");
    }
  }

  /**
   * Update the binary path at runtime. Called by the updater after symlink rotation.
   * Only takes effect on next start/restart — does not affect a running process.
   */
  updateBinaryPath(newPath: string): void {
    this.config.binary = newPath;
    console.log(`[llama] binary path updated to: ${newPath}`);
  }

  /**
   * Check if the running server supports native tool calling via the auto-parser.
   * Queries /props for chat_template_tool_use. Result is cached until restart.
   */
  async supportsNativeTools(): Promise<boolean> {
    if (this._supportsNativeTools != null) return this._supportsNativeTools;
    if (this._status !== "running") return false;

    // Deduplicate concurrent callers — all await the same promise
    if (!this._nativeToolsCheck) {
      this._nativeToolsCheck = this.fetchNativeToolSupport();
    }
    return this._nativeToolsCheck;
  }

  private async fetchNativeToolSupport(): Promise<boolean> {
    try {
      const res = await fetch(`${LLM_BASE_URL}/props`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) return false;
      const props = await res.json() as Record<string, unknown>;
      this._supportsNativeTools = "chat_template_tool_use" in props
        && typeof props.chat_template_tool_use === "string"
        && props.chat_template_tool_use.length > 0;
      console.log(`[llama] native tool calling support: ${this._supportsNativeTools}`);
      return this._supportsNativeTools;
    } catch {
      /* TODO: add logging */
      return false;
    } finally {
      this._nativeToolsCheck = null;
    }
  }

  getDevAuthToken(): string | null {
    if (process.env.NODE_ENV === "production") return null;
    const tokenFile = join(import.meta.dir, "../../.auth-token");
    try {
      if (existsSync(tokenFile)) {
        return readFileSync(tokenFile, "utf-8").trim() || null;
      }
    } catch (err) {
      console.warn("[llama] Failed to read auth token:", (err as Error).message);
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Async operation lock — serialises lifecycle methods
  // ---------------------------------------------------------------------------

  /**
   * Run `fn` under the operation lock with a timeout.
   * Only one lifecycle operation (start/stop/swap/restart) can execute at a
   * time. Concurrent callers queue behind the current one.
   *
   * If the operation exceeds `timeoutMs`, the lock is released and the
   * manager is forced into "error" state. This prevents a single hung
   * operation from blocking all future lifecycle calls.
   */
  private withLock<T>(label: string, fn: () => Promise<T>, timeoutMs = SWAP_TIMEOUT_MS): Promise<T> {
    const prev = this._opLock;
    let resolve!: () => void;
    this._opLock = new Promise<void>((r) => { resolve = r; });

    return prev.catch(() => {}).then(async () => {
      console.log(`[llama] lock acquired: ${label}`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          fn(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Operation "${label}" timed out after ${timeoutMs}ms`)),
              timeoutMs,
            );
          }),
        ]);
        clearTimeout(timer);
        return result;
      } catch (err) {
        clearTimeout(timer);
        // On timeout, force-cleanup: kill any managed process and reset to error
        const msg = getErrorMessage(err);
        if (msg.includes("timed out")) {
          console.error(`[llama] ${msg} — force-cleaning up`);
          if (this.proc) {
            try { this.proc.kill(9); } catch { /* expected: process already dead */ }
            this.proc = null;
          }
          this._error = msg;
          this.setStatus("error");
        }
        throw err;
      } finally {
        console.log(`[llama] lock released: ${label}`);
        resolve();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Public lifecycle methods (all lock-guarded)
  // ---------------------------------------------------------------------------

  /**
   * Swap to a different model preset.
   *
   * In router mode: sends POST /models/load to the running server (no restart).
   * In single mode: stops, reconfigures, and restarts with the new preset.
   */
  async swap(presetId: string): Promise<void> {
    const preset = findPreset(presetId);
    if (!preset) {
      throw new Error(`Unknown preset: ${presetId}`);
    }

    return this.withLock(`swap(${presetId})`, async () => {
      // Remote presets: just update config, no subprocess management needed
      if (preset.remote) {
        this.config.activePresetId = presetId;
        this._supportsNativeTools = null;
        this._nativeToolsCheck = null;
        console.log(`[llama] switched to remote preset "${presetId}"`);
        this.emit("status", { status: this._status, preset: presetId, remote: true });
        return;
      }

      if (this.config.routerMode && this._status === "running") {
        // Router mode: unload previous model to free VRAM, then load the new one.
        // Timeout must be less than SWAP_TIMEOUT_MS (90s) to avoid lock-timeout race.
        const routerTimeoutMs = 80_000;

        // Unload previous model (if different) to prevent VRAM accumulation
        if (this.config.activePresetId && this.config.activePresetId !== presetId) {
          try {
            const unloadRes = await fetch(`${LLM_BASE_URL}/models/unload`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ model: this.config.activePresetId }),
              signal: AbortSignal.timeout(15_000),
            });
            if (unloadRes.ok) {
              console.log(`[llama] router mode: unloaded previous model "${this.config.activePresetId}"`);
            }
          } catch {
            // Unload is best-effort — the server may not support it or the model may already be unloaded
            console.warn(`[llama] router mode: failed to unload "${this.config.activePresetId}" (non-fatal)`);
          }
        }

        // Load the new model
        try {
          const res = await fetch(`${LLM_BASE_URL}/models/load`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: presetId }),
            signal: AbortSignal.timeout(routerTimeoutMs),
          });
          if (!res.ok) {
            const text = await res.text();
            throw new Error(`Model load failed: ${res.status} ${text.slice(0, 200)}`);
          }
        } catch (err) {
          throw new Error(
            `Router model load failed: ${getErrorMessage(err)}`,
          );
        }
        // Only update config after successful load
        this.config.activePresetId = presetId;
        this.config.model = preset.modelPath;
        this._supportsNativeTools = null; // reset for new model
        this._nativeToolsCheck = null;
        console.log(`[llama] router mode: loaded model "${presetId}"`);
        return;
      }

      // Single-model mode: stop and restart
      if (this._status !== "stopped" && this._status !== "error") {
        await this._stopInner();
      }

      this.config.model = preset.modelPath;
      this.config.extraArgs = presetToArgs(preset);
      this.config.activePresetId = presetId;

      await this._startInner();
    });
  }

  async start(): Promise<void> {
    return this.withLock("start", () => this._startInner());
  }

  async stop(): Promise<void> {
    return this.withLock("stop", () => this._stopInner());
  }

  async restart(): Promise<void> {
    return this.withLock("restart", async () => {
      await this._stopInner();
      await this._startInner();
    });
  }

  // ---------------------------------------------------------------------------
  // Inner lifecycle (called under lock — never call directly from outside)
  // ---------------------------------------------------------------------------

  private async _startInner(): Promise<void> {
    if (this.proc && this._status !== "stopped" && this._status !== "error") {
      throw new Error(`Cannot start: currently ${this._status}`);
    }

    // Clean up any leftover managed process
    if (this.proc) {
      try { this.proc.kill(); } catch { /* expected: process already dead */ }
      this.proc = null;
    }

    // Port guard: kill any stale process occupying our port
    await ensurePortFree(this.config.port);

    this._error = null;
    this._supportsNativeTools = null; // reset cache for new process
    this._nativeToolsCheck = null;
    this.setStatus("starting");
    this.startedAt = Date.now();

    let args: string[];
    if (this.config.routerMode) {
      // Router mode: write INI preset file and launch without -m
      const iniDir = join(import.meta.dir, "../../.cache");
      mkdirSync(iniDir, { recursive: true });
      const iniPath = join(iniDir, "router-presets.ini");
      const iniContent = generateRouterPresetIni(MODEL_PRESETS, this.config.activePresetId ?? DEFAULT_PRESET_ID);
      writeFileSync(iniPath, iniContent, "utf-8");
      console.log(`[llama] router mode: wrote preset INI to ${iniPath}`);

      args = [
        "--port", String(this.config.port),
        ...routerModeArgs({ presetIniPath: iniPath, modelsMax: 2 }),
      ];
    } else {
      args = [
        "-m", this.config.model,
        "--port", String(this.config.port),
        ...this.config.extraArgs,
      ];
    }

    try {
      // Build LD_LIBRARY_PATH: include CUDA libs + any existing paths
      const ldPaths = [
        "/usr/local/cuda/targets/x86_64-linux/lib",
        "/usr/local/cuda/lib64",
        process.env.LD_LIBRARY_PATH,
      ].filter(Boolean).join(":");

      this.proc = Bun.spawn([this.config.binary, ...args], {
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          // Don't inherit our server's PORT
          PORT: undefined,
          // Ensure CUDA libraries are discoverable (snap may restrict LD_LIBRARY_PATH)
          LD_LIBRARY_PATH: ldPaths,
        },
      });

      console.log(`[llama] spawned PID ${this.proc.pid} on port ${this.config.port}`);

      // Pipe stdout/stderr with [llama] prefix
      this.pipeOutput(this.proc.stdout as ReadableStream<Uint8Array> | null, "stdout");
      this.pipeOutput(this.proc.stderr as ReadableStream<Uint8Array> | null, "stderr");

      // Watch for unexpected exit — auto-restart if the server ran long enough
      this.proc.exited.then((code) => {
        if (this._status !== "stopping" && this._status !== "stopped") {
          const uptime = Date.now() - this.startedAt;
          this._error = `Process exited with code ${code}`;
          this.setStatus("error");

          // Auto-restart if the server ran for a reasonable time (not a startup crash loop)
          if (uptime >= AUTO_RESTART_MIN_UPTIME_MS) {
            this._autoRestartPending = true;
            console.log(`[llama] crashed after ${(uptime / 1000).toFixed(1)}s — auto-restarting in ${AUTO_RESTART_COOLDOWN_MS / 1000}s`);
            setTimeout(() => {
              this._autoRestartPending = false;
              if (this._status === "error") {
                this.start().catch((err) =>
                  console.error("[llama] auto-restart failed:", getErrorMessage(err)),
                );
              }
            }, AUTO_RESTART_COOLDOWN_MS);
          } else {
            console.error(`[llama] crashed after only ${(uptime / 1000).toFixed(1)}s — NOT auto-restarting (likely startup failure)`);
          }
        }
        this.healthMonitor.stop();
        this.proc = null;
      });

      this.healthMonitor.start();
    } catch (err) {
      this._error = getErrorMessage(err);
      this.setStatus("error");
      this.proc = null;
    }
  }

  private async _stopInner(): Promise<void> {
    if (this._status === "stopped" || this._status === "stopping") {
      return;
    }

    this._autoRestartPending = false; // Cancel any pending auto-restart
    this.setStatus("stopping");
    this.healthMonitor.stop();

    if (this.proc) {
      // We spawned this process — kill it directly
      const proc = this.proc;
      const pid = proc.pid;
      try { proc.kill(); } catch { /* expected: process already dead */ }

      const timeout = new Promise<void>((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS));
      await Promise.race([proc.exited, timeout]);

      try { proc.kill(9); } catch { /* expected: process already dead */ }

      // Verify the process is actually dead after SIGKILL
      if (pid) {
        let confirmed = false;
        for (let i = 0; i < 10; i++) {
          try {
            process.kill(pid, 0); // throws if dead
            await new Promise<void>((r) => setTimeout(r, 300));
          } catch {
            confirmed = true; /* expected: process.kill(pid, 0) throws when process is dead */
            break;
          }
        }
        if (!confirmed) {
          console.error(`[llama] PID ${pid} still alive after SIGKILL + 3s — proceeding anyway`);
        }
      }
      this.proc = null;
    } else {
      // Externally managed process (detected via probe) — kill by port
      await killByPort(this.config.port);
    }

    // GPU memory cooldown: NVIDIA needs time to release VRAM after process death.
    // Without this, the next spawn may compete for GPU memory and crash.
    await new Promise<void>((r) => setTimeout(r, GPU_COOLDOWN_MS));

    this.setStatus("stopped");
  }

  destroy(): void {
    this.healthMonitor.stop();
    if (this.proc) {
      try { this.proc.kill(); } catch { /* expected: process already dead */ }
      this.proc = null;
    }
  }

  /** Detach from the managed process without killing it.
   *  Used during dev hot-reload so the new process can probe and reuse
   *  the already-running llama-server instead of restarting it. */
  detach(): void {
    this.healthMonitor.stop();
    this.proc = null;
    this._autoRestartPending = false;
  }

  /**
   * Probe the LLM server health endpoint.
   * Retries up to 3 times with 2s intervals to handle slow-starting servers.
   */
  async probe(): Promise<void> {
    const maxAttempts = 3;
    const retryDelayMs = 2000;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(`${LLM_BASE_URL}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        if (res.ok) {
          this._error = null;
          this._supportsNativeTools = null;
          this._nativeToolsCheck = null;
          this.setStatus("running");
          this.healthMonitor.start();
          console.log(`[llama] probe succeeded on attempt ${attempt}`);
          return;
        }
      } catch {
        // Not responding yet
      }

      if (attempt < maxAttempts) {
        console.log(`[llama] probe attempt ${attempt}/${maxAttempts} failed, retrying in ${retryDelayMs}ms`);
        await new Promise<void>((r) => setTimeout(r, retryDelayMs));
      }
    }
    // All attempts failed — status stays "stopped"
    console.log("[llama] probe: no server detected after 3 attempts");
  }

  private setStatus(status: LlamaStatus): void {
    this._status = status;
    if (status !== "error") {
      this._error = null;
    }
    const payload: LlamaStatusPayload = {
      status,
      pid: this.pid,
      ...(this._error ? { error: this._error } : {}),
    };
    this.emit("status", payload);
  }

  /**
   * Pipe child process output with rate limiting to prevent backpressure.
   * If the child produces more than MAX_LINES_PER_SEC lines/sec, excess
   * lines are dropped and a periodic summary is logged instead.
   */
  private async pipeOutput(
    stream: ReadableStream<Uint8Array> | null,
    label: string
  ): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const MAX_LINES_PER_SEC = 200;
    let lineCount = 0;
    let droppedCount = 0;
    let windowStart = Date.now();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        for (const line of text.split("\n")) {
          if (!line.trim()) continue;

          const now = Date.now();
          if (now - windowStart >= 1000) {
            // New second — flush drop summary and reset counters
            if (droppedCount > 0) {
              console.warn(`[llama:${label}] (dropped ${droppedCount} lines due to output flood)`);
              droppedCount = 0;
            }
            lineCount = 0;
            windowStart = now;
          }

          lineCount++;
          if (lineCount <= MAX_LINES_PER_SEC) {
            console.log(`[llama:${label}] ${line}`);
          } else {
            droppedCount++;
          }
        }
      }
    } catch {
      // Stream closed
    } finally {
      if (droppedCount > 0) {
        console.warn(`[llama:${label}] (dropped ${droppedCount} lines due to output flood)`);
      }
      reader.releaseLock();
    }
  }
}

export const llamaManager = new LlamaManagerImpl();
