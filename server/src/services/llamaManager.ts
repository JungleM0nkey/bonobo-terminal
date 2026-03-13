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

const HEALTH_INTERVAL_MS = 2000;
const STARTUP_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 5000;
/** Max time to wait for the port to become free after killing a stale process. */
const PORT_FREE_TIMEOUT_MS = 3000;
const PORT_FREE_POLL_MS = 200;

class LlamaManagerImpl extends EventEmitter {
  private proc: Subprocess | null = null;
  private _status: LlamaStatus = "stopped";
  private _error: string | null = null;
  private healthInterval: ReturnType<typeof setInterval> | null = null;
  private startedAt: number = 0;
  private _supportsNativeTools: boolean | null = null;
  private _nativeToolsCheck: Promise<boolean> | null = null;

  /** Async mutex — serialises start/stop/swap/restart to prevent races. */
  private _opLock: Promise<void> = Promise.resolve();

  private readonly config: LlamaConfig;

  constructor() {
    super();
    const url = new URL(LLM_BASE_URL);
    // SNAP_REAL_HOME gives the real home when Bun runs inside a snap container
    const home = process.env.SNAP_REAL_HOME ?? process.env.HOME ?? "/home";

    const envExtraArgs = process.env.LLAMA_EXTRA_ARGS;

    const binary = process.env.LLAMA_BINARY ?? join(home, "ik_llama.cpp/build/bin/llama-server");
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
    } catch {
      // ignore
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Async operation lock — serialises lifecycle methods
  // ---------------------------------------------------------------------------

  /**
   * Run `fn` under the operation lock. Only one lifecycle operation
   * (start/stop/swap/restart) can execute at a time. Concurrent callers
   * queue behind the current one.
   */
  private withLock<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const prev = this._opLock;
    let resolve!: () => void;
    this._opLock = new Promise<void>((r) => { resolve = r; });

    return prev.catch(() => {}).then(async () => {
      console.log(`[llama] lock acquired: ${label}`);
      try {
        return await fn();
      } finally {
        console.log(`[llama] lock released: ${label}`);
        resolve();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Port guard — detect and kill stale processes on our port before spawning
  // ---------------------------------------------------------------------------

  /** Check if anything is listening on the configured port. */
  private async isPortInUse(): Promise<boolean> {
    try {
      await fetch(`http://localhost:${this.config.port}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      return true; // got a response — something is there
    } catch {
      return false;
    }
  }

  /**
   * Find and kill all processes listening on our configured port.
   * Returns the first PID that was killed, or null if nothing was found.
   */
  private async killByPort(): Promise<number | null> {
    let pids: number[] = [];

    // Try lsof first (reliable PID extraction)
    try {
      const lsof = Bun.spawn(
        ["lsof", "-ti", `tcp:${this.config.port}`],
        { stdout: "pipe", stderr: "pipe" },
      );
      const output = await new Response(lsof.stdout).text();
      await lsof.exited;
      pids = output.trim().split(/\s+/)
        .map((s) => parseInt(s, 10))
        .filter((n) => Number.isFinite(n) && n > 0);
    } catch {
      // lsof not available — try fuser without -k to discover PIDs
      try {
        const fuser = Bun.spawn(
          ["fuser", `${this.config.port}/tcp`],
          { stdout: "pipe", stderr: "pipe" },
        );
        const output = await new Response(fuser.stdout).text();
        await fuser.exited;
        pids = output.trim().split(/\s+/)
          .map((s) => parseInt(s, 10))
          .filter((n) => Number.isFinite(n) && n > 0);
      } catch {
        // fuser not available either
      }
    }

    if (pids.length === 0) return null;

    // SIGTERM all discovered PIDs
    for (const p of pids) {
      console.log(`[llama] killing stale process ${p} on port ${this.config.port}`);
      try { process.kill(p, "SIGTERM"); } catch { /* already dead */ }
    }

    // Grace period for GPU memory cleanup, then SIGKILL survivors
    await new Promise<void>((r) => setTimeout(r, 3000));
    for (const p of pids) {
      try {
        process.kill(p, 0); // test if alive
        process.kill(p, "SIGKILL");
        console.log(`[llama] SIGKILL sent to stubborn PID ${p}`);
      } catch { /* dead */ }
    }

    return pids[0];
  }

  /**
   * Wait until the port is free, polling every PORT_FREE_POLL_MS.
   * Throws if the port is still in use after PORT_FREE_TIMEOUT_MS.
   */
  private async waitForPortFree(): Promise<void> {
    const deadline = Date.now() + PORT_FREE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!(await this.isPortInUse())) return;
      await new Promise<void>((r) => setTimeout(r, PORT_FREE_POLL_MS));
    }
    throw new Error(
      `Port ${this.config.port} still in use after killing stale process — cannot start`,
    );
  }

  /**
   * Ensure the port is free before spawning. If a stale process is detected,
   * kill it and wait for the port to become available.
   */
  private async ensurePortFree(): Promise<void> {
    if (!(await this.isPortInUse())) return;

    // Something is on our port that we didn't spawn
    console.warn(`[llama] port ${this.config.port} is in use — cleaning up stale process`);
    const killed = await this.killByPort();
    if (killed != null) {
      console.log(`[llama] killed stale PID ${killed}, waiting for port to free`);
    }
    await this.waitForPortFree();
    console.log(`[llama] port ${this.config.port} is now free`);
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
        // Router mode: load the model via API (no restart needed)
        try {
          const res = await fetch(`${LLM_BASE_URL}/models/load`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: presetId }),
            signal: AbortSignal.timeout(120_000), // model load can be slow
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
      try { this.proc.kill(); } catch { /* already dead */ }
      this.proc = null;
    }

    // Port guard: kill any stale process occupying our port
    await this.ensurePortFree();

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

      // Watch for unexpected exit
      this.proc.exited.then((code) => {
        if (this._status !== "stopping" && this._status !== "stopped") {
          this._error = `Process exited with code ${code}`;
          this.setStatus("error");
        }
        this.stopHealthCheck();
        this.proc = null;
      });

      this.startHealthCheck();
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

    this.setStatus("stopping");
    this.stopHealthCheck();

    if (this.proc) {
      // We spawned this process — kill it directly
      const proc = this.proc;
      try { proc.kill(); } catch { /* already dead */ }

      const timeout = new Promise<void>((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS));
      await Promise.race([proc.exited, timeout]);

      try { proc.kill(9); } catch { /* already dead */ }
      this.proc = null;
    } else {
      // Externally managed process (detected via probe) — kill by port
      await this.killByPort();
    }

    this.setStatus("stopped");
  }

  destroy(): void {
    this.stopHealthCheck();
    if (this.proc) {
      try { this.proc.kill(); } catch { /* already dead */ }
      this.proc = null;
    }
  }

  /**
   * Probe the LLM server health endpoint once.
   * Used for initial status detection on server startup.
   */
  async probe(): Promise<void> {
    try {
      const res = await fetch(`${LLM_BASE_URL}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        this._error = null;
        this._supportsNativeTools = null; // reset cache — model may have changed
        this._nativeToolsCheck = null;
        this.setStatus("running");
        // Monitor the external process so we detect when it goes down
        this.startHealthCheck();
      }
    } catch {
      // Not running — status stays "stopped"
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
    };
    this.emit("status", payload);
  }

  private startHealthCheck(): void {
    this.stopHealthCheck();
    this.healthInterval = setInterval(() => this.checkHealth(), HEALTH_INTERVAL_MS);
  }

  private stopHealthCheck(): void {
    if (this.healthInterval) {
      clearInterval(this.healthInterval);
      this.healthInterval = null;
    }
  }

  private async checkHealth(): Promise<void> {
    // If we have a managed process and it has exited, don't trust port health —
    // something else may have taken the port.
    if (this.proc && this.proc.exitCode !== null) {
      this._error = `Managed process exited (code ${this.proc.exitCode}) but health check still running`;
      this.setStatus("error");
      this.stopHealthCheck();
      return;
    }

    try {
      const res = await fetch(`${LLM_BASE_URL}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok && this._status === "starting") {
        this.setStatus("running");
      }
    } catch {
      // Still starting or went down
      if (this._status === "starting") {
        const elapsed = Date.now() - this.startedAt;
        if (elapsed > STARTUP_TIMEOUT_MS) {
          this._error = "Startup timeout — server did not become healthy within 60s";
          this.setStatus("error");
          this.stopHealthCheck();
        }
      } else if (this._status === "running") {
        // Server went down unexpectedly
        this._error = "Health check failed — server stopped responding";
        this.setStatus("error");
        this.stopHealthCheck();
      }
    }
  }

  private async pipeOutput(
    stream: ReadableStream<Uint8Array> | null,
    label: string
  ): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        for (const line of text.split("\n")) {
          if (line.trim()) {
            console.log(`[llama:${label}] ${line}`);
          }
        }
      }
    } catch {
      // Stream closed
    } finally {
      reader.releaseLock();
    }
  }
}

export const llamaManager = new LlamaManagerImpl();
