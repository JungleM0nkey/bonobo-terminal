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
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LLM_BASE_URL } from "./llmService.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { AsyncLock } from "../../utils/asyncLock.js";
import { getDevAuthToken } from "../auth.js";
import { USER_DATA_DIR } from "../../config/paths.js";
import { findBinaryInDir } from "../../utils/findBinary.js";

const log = createLogger("llama");
import {
  MODEL_PRESETS,
  ALL_PRESETS,
  DEFAULT_PRESET_ID,
  findPreset,
  presetToArgs,
  generateRouterPresetIni,
  routerModeArgs,
  getHFPresets,
  type ModelPreset,
} from "../../config/modelPresets.js";
import { resolvePreset, getActivePresetId, setActivePresetId } from "../../config/presetOverrides.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { ensurePortFree, killByPort, findPidsOnPort } from "./portGuard.js";
import { HealthMonitor } from "./llamaHealthMonitor.js";
import { CrashTracker, type CrashRecord } from "./llamaCrashTracker.js";
import { pipeOutput, startAdoptedPollLoop, EXIT_CODE_SIGNALS } from "./llamaProcessRunner.js";

export type { CrashRecord };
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
  /** Active preset ID — included so SSE subscribers can detect preset changes. */
  activePresetId?: string | null;
}

const STOP_TIMEOUT_MS = 5000;
/** Max time for an entire swap (stop + start) before force-aborting. */
const SWAP_TIMEOUT_MS = 90_000;
/** GPU memory cooldown after killing a process (ms). */
const GPU_COOLDOWN_MS = 5000;
/** Cooldown before auto-restarting after a crash (ms).
 *  Must exceed worst-case NVIDIA GPU memory release time (3-10s). */
const AUTO_RESTART_COOLDOWN_MS = 8000;
/** Minimum uptime (ms) before auto-restart is allowed (prevents restart loops). */
const AUTO_RESTART_MIN_UPTIME_MS = 10_000;
/** Crash-loop detection: refuse auto-restart if this many crashes occur in the window. */
const CRASH_LOOP_THRESHOLD = 3;
const CRASH_LOOP_WINDOW_MS = 60_000;

class LlamaManagerImpl extends EventEmitter {
  private proc: Subprocess | null = null;
  private _status: LlamaStatus = "stopped";
  private _error: string | null = null;
  private startedAt: number = 0;
  private _supportsNativeTools: boolean | null = null;
  private _nativeToolsCheck: Promise<boolean> | null = null;

  /** True when an auto-restart is scheduled but hasn't fired yet. */
  private _autoRestartPending = false;

  /** Handle for the auto-restart timer so it can be cancelled on stop. */
  private _autoRestartTimer: ReturnType<typeof setTimeout> | undefined;

  /** Ring buffer of recent crash records (max 10). */
  private _crashes = new CrashTracker();

  /** Async mutex — serialises start/stop/swap/restart to prevent races. */
  private _opLock = new AsyncLock("llama");

  /** When true, chatOrchestrator should reject new requests (503 + Retry-After). */
  private _draining = false;

  /** PID of an adopted (externally spawned) process discovered via probe().
   *  When set, a polling loop monitors /proc/<pid> for liveness. */
  private _adoptedPid: number | null = null;
  private _stopAdoptedPoll: (() => void) | null = null;

  /** Extracted health-check lifecycle (interval, backoff, frozen-process detection). */
  private readonly healthMonitor: HealthMonitor;

  private readonly config: LlamaConfig;

  constructor() {
    super();
    const url = new URL(LLM_BASE_URL);
    // SNAP_REAL_HOME gives the real home when Bun runs inside a snap container
    const home = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

    const envExtraArgs = process.env.LLAMA_EXTRA_ARGS;

    const managedDir = join(
      process.env.LLAMA_BINARIES_DIR ?? join(USER_DATA_DIR, "binaries/ik_llama"),
      "current",
    );
    const managedBinary = existsSync(managedDir) ? findBinaryInDir(managedDir, "llama-server", 3) : null;
    const binary = process.env.LLAMA_BINARY
      ?? (managedBinary ?? join(home, "ik_llama.cpp/build/bin/llama-server"));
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
      const startupPresetId = getActivePresetId() ?? DEFAULT_PRESET_ID;
      const startupPreset = resolvePreset(startupPresetId) ?? resolvePreset(DEFAULT_PRESET_ID) ?? findPreset(DEFAULT_PRESET_ID)!;
      const effectiveId = findPreset(startupPresetId) ? startupPresetId : DEFAULT_PRESET_ID;
      this.config = {
        binary,
        model: process.env.LLAMA_MODEL ?? startupPreset.modelPath,
        port,
        extraArgs: presetToArgs(startupPreset),
        activePresetId: effectiveId,
        routerMode,
      };
      log.info(`startup preset: ${effectiveId}${effectiveId !== DEFAULT_PRESET_ID ? " (persisted)" : ""}`);
    }

    // Wire up health monitor with callbacks into manager state
    this.healthMonitor = new HealthMonitor({
      onStatusChange: (status, error) => {
        if (error) this._error = error;
        this.setStatus(status);
      },
      onRestartNeeded: () => {
        this.restart().catch((err) =>
          log.error(`auto-restart failed: ${getErrorMessage(err)}`),
        );
      },
      getStatus: () => this._status as "starting" | "running" | "error" | "stopped",
      getStartedAt: () => this.startedAt,
      hasProcessExited: () => {
        if (this.proc) return this.proc.exitCode !== null;
        if (this._adoptedPid) {
          try { process.kill(this._adoptedPid, 0); return false; } catch { return true; }
        }
        return false; // no process to check
      },
      getProcessExitCode: () => this.proc?.exitCode ?? null,
    });
  }

  get status(): LlamaStatus {
    return this._status;
  }

  get pid(): number | null {
    return this.proc?.pid ?? this._adoptedPid;
  }

  get error(): string | null {
    return this._error;
  }

  getConfig(): LlamaConfig {
    return { ...this.config };
  }

  getPresets(): ModelPreset[] {
    return [...ALL_PRESETS, ...getHFPresets()];
  }

  /** Whether the server is draining (rejecting new requests before binary swap). */
  get draining(): boolean {
    return this._draining;
  }

  /** True when an auto-restart has been scheduled and hasn't completed yet. */
  get autoRestartPending(): boolean {
    return this._autoRestartPending;
  }

  /** Recent crash history (newest last, max 10 entries). */
  get crashHistory(): CrashRecord[] {
    return this._crashes.history;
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
      log.info("entering drain mode — new requests will be rejected");
    } else {
      log.info("drain mode cleared");
    }
  }

  /**
   * Update the binary path at runtime. Called by the updater after symlink rotation.
   * Only takes effect on next start/restart — does not affect a running process.
   */
  updateBinaryPath(newPath: string): void {
    this.config.binary = newPath;
    log.info(`binary path updated to: ${newPath}`);
  }

  /** Current binary path. */
  get binaryPath(): string {
    return this.config.binary;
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
      log.info(`native tool calling support: ${this._supportsNativeTools}`);
      return this._supportsNativeTools;
    } catch (err) {
      log.debug(`failed to fetch /props for native tool support check: ${getErrorMessage(err)}`);
      return false;
    } finally {
      this._nativeToolsCheck = null;
    }
  }

  getDevAuthToken(): string | null {
    return getDevAuthToken();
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
  private withLock<T>(_label: string, fn: () => Promise<T>, timeoutMs = SWAP_TIMEOUT_MS): Promise<T> {
    return this._opLock.withLock(fn, timeoutMs, () => {
      if (this.proc) {
        try { this.proc.kill(9); } catch { /* expected: process already dead */ }
        this.proc = null;
      }
      this._error = `Operation timed out after ${timeoutMs}ms`;
      this.setStatus("error");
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
    const preset = resolvePreset(presetId) ?? findPreset(presetId);
    if (!preset) {
      throw new Error(`Unknown preset: ${presetId}`);
    }

    return this.withLock(`swap(${presetId})`, async () => {
      // Remote presets: stop local llama-server to free VRAM, then update config
      if (preset.remote) {
        if (this._status === "running" || this._status === "starting") {
          log.info("stopping local model before switching to remote preset");
          await this._stopInner();
        }
        this.config.activePresetId = presetId;
        // Persist after success so a failed swap doesn't leave stale config
        setActivePresetId(presetId);
        this._supportsNativeTools = null;
        this._nativeToolsCheck = null;
        log.info(`switched to remote preset "${presetId}"`);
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
              log.info(`router mode: unloaded previous model "${this.config.activePresetId}"`);
            }
          } catch {
            // Unload is best-effort — the server may not support it or the model may already be unloaded
            log.warn(`router mode: failed to unload "${this.config.activePresetId}" (non-fatal)`);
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
        // Only update config + persist after successful load
        this.config.activePresetId = presetId;
        this.config.model = preset.modelPath;
        this._supportsNativeTools = null; // reset for new model
        this._nativeToolsCheck = null;
        setActivePresetId(presetId);
        log.info(`router mode: loaded model "${presetId}"`);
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
      // Persist only after successful start so a missing-model swap doesn't
      // leave stale config that fails on next server restart
      setActivePresetId(presetId);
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
    // Remote preset guard: skip local spawn entirely.
    // swap() already short-circuits for remote presets, but start/restart/updater/
    // buildManager/boot-auto-start all reach _startInner directly. Without this guard
    // they would spawn llama-server with a garbage local config (empty modelPath).
    const activeId = this.config.activePresetId;
    const activePreset = activeId
      ? (resolvePreset(activeId) ?? findPreset(activeId))
      : null;
    if (activePreset?.remote) {
      log.info(`active preset "${activeId}" is remote — skipping local llama-server spawn`);
      this._error = null;
      this.setStatus("stopped");
      this.emit("status", { status: "stopped", preset: activeId, remote: true });
      return;
    }

    if (this.proc && this._status !== "stopped" && this._status !== "error") {
      throw new Error(`Cannot start: currently ${this._status}`);
    }

    // Clean up any leftover managed or adopted process
    this._stopAdoptedPollLoop();
    this._adoptedPid = null;
    if (this.proc) {
      try { this.proc.kill(); } catch { /* expected: process already dead */ }
      this.proc = null;
    }

    // Free VRAM: unload local Ollama summarizer model before spawning llama-server.
    // Granite 350M occupies ~900MB VRAM which can cause KV cache allocation to fail.
    try {
      const { unloadLocalSummarizer } = await import("../localSummarizerService.js");
      await unloadLocalSummarizer();
    } catch { /* not critical — summarizer may not be initialized */ }

    // Port guard: kill any stale process occupying our port
    const killedStale = await ensurePortFree(this.config.port);
    if (killedStale) {
      // GPU cooldown — VRAM may still be releasing after an external kill
      await new Promise<void>((r) => setTimeout(r, GPU_COOLDOWN_MS));
    }

    // Pre-spawn file existence checks — produce clear config errors instead of
    // opaque SIGSEGV / SIGABRT crashes from within llama-server.
    const pathError = this._validatePaths();
    if (pathError) {
      this._error = pathError;
      this.setStatus("error");
      throw new Error(pathError);
    }

    this._error = null;
    this._supportsNativeTools = null; // reset cache for new process
    this._nativeToolsCheck = null;
    this.setStatus("starting");
    this.startedAt = Date.now();

    const args = this._buildSpawnArgs();
    this._spawnAndWireProcess(args);
  }

  /**
   * Validate that required files exist before spawning llama-server.
   * Returns an error message string if validation fails, or null if all paths are valid.
   */
  private _validatePaths(): string | null {
    if (!existsSync(this.config.binary)) {
      return `llama-server binary not found at ${this.config.binary}`;
    }
    if (!this.config.routerMode && !existsSync(this.config.model)) {
      return `Model file not found at ${this.config.model}`;
    }
    if (!this.config.routerMode) {
      const mmprojIdx = this.config.extraArgs.indexOf("--mmproj");
      if (mmprojIdx !== -1) {
        const mmprojPath = this.config.extraArgs[mmprojIdx + 1];
        if (mmprojPath && !existsSync(mmprojPath)) {
          return `Vision model (mmproj) not found at ${mmprojPath}`;
        }
      }
    }
    return null;
  }

  /**
   * Build the CLI argument list for llama-server.
   * In router mode: writes the INI preset file and returns router args (no -m).
   * In single mode: returns standard args with -m, --port, and extraArgs.
   */
  private _buildSpawnArgs(): string[] {
    if (this.config.routerMode) {
      // Router mode: write INI preset file and launch without -m
      const iniDir = join(import.meta.dir, "../../.cache");
      mkdirSync(iniDir, { recursive: true });
      const iniPath = join(iniDir, "router-presets.ini");
      const iniContent = generateRouterPresetIni(MODEL_PRESETS, this.config.activePresetId ?? DEFAULT_PRESET_ID);
      writeFileSync(iniPath, iniContent, "utf-8");
      log.info(`router mode: wrote preset INI to ${iniPath}`);

      return [
        "--port", String(this.config.port),
        ...routerModeArgs({ presetIniPath: iniPath, modelsMax: 2 }),
      ];
    }

    return [
      "-m", this.config.model,
      "--port", String(this.config.port),
      ...this.config.extraArgs,
    ];
  }

  /**
   * Spawn the llama-server subprocess and wire up stdout/stderr piping,
   * exit handler with crash recording and auto-restart, and start the health monitor.
   */
  private _spawnAndWireProcess(args: string[]): void {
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

      log.info(`spawned PID ${this.proc.pid} on port ${this.config.port}`);

      // Pipe stdout/stderr with [llama] prefix
      pipeOutput(this.proc.stdout as ReadableStream<Uint8Array> | null, "stdout");
      pipeOutput(this.proc.stderr as ReadableStream<Uint8Array> | null, "stderr");

      // Watch for unexpected exit — auto-restart if the server ran long enough
      const spawnedProc = this.proc; // capture reference for safe comparison in callback
      this.proc.exited.then((code) => {
        if (this._status !== "stopping" && this._status !== "stopped") {
          const uptime = Date.now() - this.startedAt;
          const signal = code != null ? (EXIT_CODE_SIGNALS[code] ?? `unknown(${code})`) : "unknown";
          const willRestart = uptime >= AUTO_RESTART_MIN_UPTIME_MS;

          // Structured crash log
          log.error(
            `llama-server crashed: exit_code=${code ?? "null"} signal=${signal} ` +
            `uptime=${(uptime / 1000).toFixed(1)}s auto_restart=${willRestart} ` +
            `preset=${this.config.activePresetId ?? "none"}`,
          );

          // Record crash in ring buffer
          this._crashes.record({
            timestamp: Date.now(),
            exitCode: code ?? null,
            signal,
            uptimeMs: uptime,
            autoRestarted: willRestart,
            presetId: this.config.activePresetId,
          });

          this._error = `Process exited with code ${code}`;
          this.setStatus("error");

          // Auto-restart if the server ran for a reasonable time (not a startup crash loop)
          if (!this._scheduleAutoRestart(uptime)) {
            log.error(`crashed after only ${(uptime / 1000).toFixed(1)}s — NOT auto-restarting (likely startup failure)`);
          }
        }
        this.healthMonitor.stop();
        // Only null proc if it's still the same process — a concurrent restart
        // may have already replaced it with a new process reference
        if (this.proc === spawnedProc) this.proc = null;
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
    if (this._autoRestartTimer) {
      clearTimeout(this._autoRestartTimer);
      this._autoRestartTimer = undefined;
    }
    // Stop adopted poll loop BEFORE killing — prevents transient "error" status
    // emission from onDeath racing with the deliberate stop.
    this._stopAdoptedPollLoop();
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
          log.error(`PID ${pid} still alive after SIGKILL + 3s — proceeding anyway`);
        }
      }
      this.proc = null;
    } else {
      // Externally managed process (detected via probe) — kill by port
      await killByPort(this.config.port);
      await ensurePortFree(this.config.port);
    }

    // GPU memory cooldown: NVIDIA needs time to release VRAM after process death.
    // Without this, the next spawn may compete for GPU memory and crash.
    await new Promise<void>((r) => setTimeout(r, GPU_COOLDOWN_MS));

    this.setStatus("stopped");

    // Reload local Ollama summarizer model now that VRAM is freed.
    try {
      const { reloadLocalSummarizer } = await import("../localSummarizerService.js");
      reloadLocalSummarizer().catch((err) => {
        log.warn(`failed to reload local summarizer: ${getErrorMessage(err)}`);
      });
    } catch { /* not critical */ }
  }

  destroy(): void {
    this.healthMonitor.stop();
    this._stopAdoptedPollLoop();
    this._adoptedPid = null;
    if (this._autoRestartTimer) {
      clearTimeout(this._autoRestartTimer);
      this._autoRestartTimer = undefined;
    }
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
    this._stopAdoptedPollLoop();
    this._adoptedPid = null;
    this.proc = null;
    this._autoRestartPending = false;
    if (this._autoRestartTimer) {
      clearTimeout(this._autoRestartTimer);
      this._autoRestartTimer = undefined;
    }
  }

  /**
   * Probe the LLM server health endpoint.
   * Retries up to 3 times with 2s intervals to handle slow-starting servers.
   * If a running server is found, adopts its PID and monitors liveness.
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

          // Adopt the orphaned process: find its PID so we can detect crashes.
          const pids = await findPidsOnPort(this.config.port);
          if (pids.length > 0) {
            this._adoptedPid = pids[0];
            this.startedAt = Date.now(); // Track adoption time for uptime guard
            this._startAdoptedPollLoop();
            log.info(`probe succeeded on attempt ${attempt} — adopted PID ${pids[0]}`);
          } else {
            log.info(`probe succeeded on attempt ${attempt} (PID not discoverable)`);
          }

          this.setStatus("running");
          this.healthMonitor.start();
          return;
        }
      } catch {
        // Not responding yet
      }

      if (attempt < maxAttempts) {
        log.info(`probe attempt ${attempt}/${maxAttempts} failed, retrying in ${retryDelayMs}ms`);
        await new Promise<void>((r) => setTimeout(r, retryDelayMs));
      }
    }
    // All attempts failed — status stays "stopped"
    log.info("probe: no server detected after 3 attempts");
  }

  /**
   * Schedule an auto-restart after a crash, if the process ran long enough.
   * Returns true if a restart was scheduled, false if the uptime was too short
   * or a crash loop was detected.
   */
  private _scheduleAutoRestart(uptimeMs: number): boolean {
    if (uptimeMs < AUTO_RESTART_MIN_UPTIME_MS) {
      return false;
    }

    // Crash-loop guard: refuse restart if too many recent crashes
    const recentCrashes = this._crashes.recentCount(CRASH_LOOP_WINDOW_MS);
    if (recentCrashes >= CRASH_LOOP_THRESHOLD) {
      log.error(
        `crash loop detected (${recentCrashes} crashes in ${CRASH_LOOP_WINDOW_MS / 1000}s) — NOT auto-restarting`,
      );
      return false;
    }

    this._autoRestartPending = true;
    log.info(`auto-restarting in ${AUTO_RESTART_COOLDOWN_MS / 1000}s (crash ${recentCrashes}/${CRASH_LOOP_THRESHOLD} in window)`);
    this._autoRestartTimer = setTimeout(() => {
      this._autoRestartPending = false;
      this._autoRestartTimer = undefined;
      if (this._status === "error") {
        this.start().catch((err) =>
          log.error(`auto-restart failed: ${getErrorMessage(err)}`),
        );
      }
    }, AUTO_RESTART_COOLDOWN_MS);
    return true;
  }

  /** Poll /proc/<pid> every 2s to detect when an adopted process dies.
   *  Triggers the same crash handling as a native subprocess exit. */
  private _startAdoptedPollLoop(): void {
    this._stopAdoptedPollLoop();
    const pid = this._adoptedPid;
    if (!pid) return;

    this._stopAdoptedPoll = startAdoptedPollLoop(pid, 2000, () => {
      const uptime = Date.now() - this.startedAt;
      const willRestart = uptime >= AUTO_RESTART_MIN_UPTIME_MS;
      log.error(
        `adopted process ${pid} is dead — uptime=${(uptime / 1000).toFixed(1)}s auto_restart=${willRestart}`,
      );
      this._stopAdoptedPoll = null;
      this._adoptedPid = null;
      this._error = `Adopted process ${pid} exited unexpectedly`;
      this.setStatus("error");
      this.healthMonitor.stop();

      // Auto-restart only if the process ran long enough (prevents crash loop)
      this._scheduleAutoRestart(uptime);
    });
  }

  private _stopAdoptedPollLoop(): void {
    if (this._stopAdoptedPoll) {
      this._stopAdoptedPoll();
      this._stopAdoptedPoll = null;
    }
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
      activePresetId: this.config.activePresetId,
    };
    this.emit("status", payload);
  }

}

export const llamaManager = new LlamaManagerImpl();
