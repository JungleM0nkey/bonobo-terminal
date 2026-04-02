import { createLogger } from "../utils/logger.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { fireAndForget } from "../utils/fireAndForget.js";
import { AsyncLock } from "../utils/asyncLock.js";
import { MELMBOX_HOST } from "../config/networkRegistry.js";

const log = createLogger("ltx-service");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const LTX_HOST = MELMBOX_HOST;
const LTX_PORT = 8188;
const LTX_BASE_URL = `http://${LTX_HOST}:${LTX_PORT}`;
const MELMBOX_SSH = "melmbox";
const LTX_DIR = "/mnt/fast/comfyui";
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const HEALTH_POLL_INTERVAL_MS = 3000;
const HEALTH_POLL_TIMEOUT_MS = 120_000;
const SSH_CONNECT_TIMEOUT = 10;
const SSH_PROCESS_TIMEOUT_MS = 30_000;
const MAX_FAILURES = 3;
const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const VRAM_THRESHOLD_MB = 4096;
const VRAM_MAX_AFTER_UNLOAD_MB = 6144;
const OLLAMA_PORT = 11434;
const RAM_MIN_AVAILABLE_MB = 8192; // Require at least 8 GB available RAM before starting

// Docker containers to stop/start on melmbox for RAM headroom.
// The text encoder runs on CPU and needs ~11 GB RAM.
// Override via LTX_HEAVY_CONTAINERS env var (comma-separated).
const HEAVY_CONTAINERS_DEFAULT =
  "mindbase-ollama-dev,jellyfin,clamav,clamav-web,selenium-hub,selenium-chrome,selenium-firefox,docling,playwright-chrome";
const HEAVY_CONTAINERS = (process.env.LTX_HEAVY_CONTAINERS ?? HEAVY_CONTAINERS_DEFAULT)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LtxState = "idle" | "starting" | "ready" | "busy" | "stopping" | "error";

interface SshResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface LtxHealth {
  status: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

class LtxService {
  private _state: LtxState = "idle";
  private _opLock = new AsyncLock("ltx");
  private _idleTimer: ReturnType<typeof setTimeout> | null = null;
  private _failures: number[] = [];
  private _errorCooldownUntil = 0;
  private _heartbeat?: () => void;

  /** Set an external heartbeat callback (e.g. llamaManager.markChunkReceived). */
  setHeartbeat(fn: () => void): void {
    this._heartbeat = fn;
  }

  // ---- Public getters -----------------------------------------------------

  get state(): LtxState {
    return this._state;
  }

  get baseUrl(): string {
    return LTX_BASE_URL;
  }

  // ---- State management ---------------------------------------------------

  private setState(next: LtxState): void {
    if (this._state !== next) {
      log.info(`state: ${this._state} -> ${next}`);
      this._state = next;
    }
  }

  // ---- Async operation lock -----------------------------------------------

  /**
   * Run `fn` under the operation lock with a timeout.
   * Only one lifecycle operation can execute at a time. Concurrent callers
   * queue behind the current one.
   */
  private withLock<T>(_label: string, fn: () => Promise<T>, timeoutMs = SSH_PROCESS_TIMEOUT_MS): Promise<T> {
    return this._opLock.withLock(fn, timeoutMs, () => {
      this.setState("error");
    });
  }

  // ---- SSH helper ---------------------------------------------------------

  /**
   * Execute a command on melmbox via SSH using Bun.spawn.
   * Returns stdout, stderr and exit code.
   */
  private async sshExec(command: string): Promise<SshResult> {
    const proc = Bun.spawn(
      [
        "ssh",
        "-o", `ConnectTimeout=${SSH_CONNECT_TIMEOUT}`,
        "-o", "BatchMode=yes",
        MELMBOX_SSH,
        command,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
  }

  // ---- RAM management (stop/start heavy containers) ----------------------

  /**
   * Stop heavy Docker containers on melmbox to free RAM for the text encoder.
   * The Gemma text encoder runs on CPU and needs ~11 GB RAM.
   */
  private async freeRam(): Promise<void> {
    const containerList = HEAVY_CONTAINERS.join(" ");
    log.info(`Stopping heavy containers for RAM headroom: ${containerList}`);
    const { exitCode } = await this.sshExec(
      `docker stop ${containerList} 2>/dev/null; true`,
    );
    if (exitCode !== 0 && exitCode !== 255) {
      log.warn("Some containers may not have stopped");
    }
  }

  /**
   * Restart previously stopped containers after ComfyUI shuts down.
   */
  private async restoreContainers(): Promise<void> {
    const containerList = HEAVY_CONTAINERS.join(" ");
    log.info(`Restarting containers: ${containerList}`);
    await this.sshExec(`docker start ${containerList} 2>/dev/null; true`);
  }

  // ---- VRAM pre-flight ----------------------------------------------------

  /**
   * Check GPU VRAM on melmbox. If usage exceeds the threshold, attempt to
   * unload Ollama models. Throws if VRAM remains above the hard limit.
   */
  private async checkVram(): Promise<void> {
    const parseVramMb = (raw: string): number => {
      // nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits
      // returns e.g. "1234" (MiB)
      const val = parseInt(raw, 10);
      return Number.isNaN(val) ? 0 : val;
    };

    const queryVram = async (): Promise<number> => {
      const { stdout, exitCode } = await this.sshExec(
        "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits",
      );
      if (exitCode !== 0) {
        log.warn("nvidia-smi query failed, skipping VRAM check");
        return 0;
      }
      return parseVramMb(stdout);
    };

    const vram = await queryVram();
    log.info(`VRAM usage: ${vram} MB (threshold: ${VRAM_THRESHOLD_MB} MB)`);

    if (vram <= VRAM_THRESHOLD_MB) return;

    // Attempt to unload Ollama models
    log.info("VRAM above threshold, requesting Ollama model unload");
    try {
      await fetch(`http://${LTX_HOST}:${OLLAMA_PORT}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "", keep_alive: 0 }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      log.warn("Ollama unload request failed (service may be down)");
    }

    // Re-check after unload attempt
    const vramAfter = await queryVram();
    log.info(`VRAM after unload: ${vramAfter} MB (hard limit: ${VRAM_MAX_AFTER_UNLOAD_MB} MB)`);

    if (vramAfter > VRAM_MAX_AFTER_UNLOAD_MB) {
      throw new Error(
        `VRAM still at ${vramAfter} MB after Ollama unload (limit: ${VRAM_MAX_AFTER_UNLOAD_MB} MB). ` +
        `Free GPU memory on melmbox before starting LTX.`,
      );
    }
  }

  // ---- RAM pre-flight -----------------------------------------------------

  /**
   * Check available RAM on melmbox. ComfyUI's LTX-2.3 pipeline peaks at
   * ~23 GB RSS during video generation. If available RAM (after freeRam()
   * stops heavy containers) is too low, refuse to start.
   */
  private async checkRam(): Promise<void> {
    const { stdout, exitCode } = await this.sshExec(
      "awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo",
    );
    if (exitCode !== 0) {
      log.warn("RAM check failed, proceeding anyway");
      return;
    }
    const availableMb = parseInt(stdout, 10);
    if (Number.isNaN(availableMb)) return;

    log.info(`Available RAM: ${availableMb} MB (minimum: ${RAM_MIN_AVAILABLE_MB} MB)`);

    if (availableMb < RAM_MIN_AVAILABLE_MB) {
      throw new Error(
        `Insufficient RAM on melmbox: ${availableMb} MB available, need ${RAM_MIN_AVAILABLE_MB} MB. ` +
        `Free memory or stop services before starting LTX.`,
      );
    }
  }

  // ---- Failure tracking ---------------------------------------------------

  private recordFailure(): void {
    const now = Date.now();
    this._failures.push(now);
    // Trim to window
    this._failures = this._failures.filter((t) => now - t < FAILURE_WINDOW_MS);

    if (this._failures.length >= MAX_FAILURES) {
      log.error(`${MAX_FAILURES} failures in ${FAILURE_WINDOW_MS / 1000}s -- entering error state`);
      this._errorCooldownUntil = now + FAILURE_WINDOW_MS;
      this.setState("error");
    }
  }

  // ---- Health check -------------------------------------------------------

  /**
   * Probe the ComfyUI service. Returns a health-like object or null
   * if unreachable. ComfyUI returns 200 on root when ready.
   */
  async checkHealth(): Promise<LtxHealth | null> {
    try {
      const res = await fetch(`${LTX_BASE_URL}/system_stats`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      // ComfyUI /system_stats returns GPU info etc. — treat any 200 as "ready"
      return { status: "ready" };
    } catch {
      return null;
    }
  }

  // ---- Lifecycle: ensure running ------------------------------------------

  /**
   * Ensure the LTX container is running and healthy. Starts the container
   * via SSH if needed, then polls /health until ready.
   */
  async ensureRunning(signal?: AbortSignal, onProgress?: (status: string) => void): Promise<void> {
    return this.withLock("ensureRunning", async () => {
      // Already running — verify with a quick health check to catch stale adoption
      if (this._state === "ready" || this._state === "busy") {
        const health = await this.checkHealth();
        if (health) return; // genuinely running
        log.warn("LTX state was 'ready' but health check failed — restarting");
        this.setState("idle");
        // fall through to start flow
      }

      // Error cooldown
      if (this._state === "error") {
        const remaining = this._errorCooldownUntil - Date.now();
        if (remaining > 0) {
          throw new Error(
            `LTX service in error state, cooldown expires in ${Math.ceil(remaining / 1000)}s`,
          );
        }
        // Cooldown expired, allow retry
        log.info("Error cooldown expired, allowing retry");
      }

      // Wait for stop to finish
      if (this._state === "stopping") {
        log.info("Waiting for stop to complete...");
        const stopDeadline = Date.now() + 10_000;
        while (this._state === "stopping" && Date.now() < stopDeadline) {
          await new Promise((r) => setTimeout(r, 500));
        }
        if (this._state === "stopping") {
          throw new Error("Timed out waiting for stop to complete");
        }
      }

      // Cancel idle shutdown timer
      if (this._idleTimer) {
        clearTimeout(this._idleTimer);
        this._idleTimer = null;
      }

      this.setState("starting");

      try {
        // Free RAM by stopping heavy containers
        onProgress?.("Freeing RAM (stopping heavy containers)...");
        await this.freeRam();

        // RAM pre-flight (after freeing containers)
        onProgress?.("Checking available RAM...");
        await this.checkRam();

        // VRAM pre-flight
        onProgress?.("Checking GPU VRAM...");
        await this.checkVram();

        // Start ComfyUI process via startup script (nohup + background)
        onProgress?.("Starting ComfyUI process...");
        const { exitCode, stderr } = await this.sshExec(
          `nohup bash ${LTX_DIR}/start.sh > /tmp/comfyui.log 2>&1 &`,
        );

        if (exitCode === 255) {
          throw new Error("SSH authentication failure (exit 255) -- check SSH keys for melmbox");
        }
        if (exitCode !== 0) {
          throw new Error(`ComfyUI start failed (exit ${exitCode}): ${stderr}`);
        }

        log.info("ComfyUI process started, polling /system_stats...");

        // Poll health — emit progress every ~15s to keep SSE stream alive
        // (frontend stale detection fires at 180s with no data)
        const PROGRESS_INTERVAL_MS = 15_000;
        const startMs = Date.now();
        const deadline = startMs + HEALTH_POLL_TIMEOUT_MS;
        let lastProgressMs = startMs;
        onProgress?.("Waiting for ComfyUI to become ready...");

        while (Date.now() < deadline) {
          if (signal?.aborted) {
            throw new Error("ensureRunning aborted by caller");
          }

          // Heartbeat to prevent health monitor false-positive on llama side
          this._heartbeat?.();

          const health = await this.checkHealth();

          if (health?.status === "error") {
            throw new Error(
              `LTX container reported error status: ${JSON.stringify(health)}`,
            );
          }

          if (health?.status === "ready") {
            this.setState("ready");
            log.info("LTX container is ready");
            return;
          }

          if (Date.now() - lastProgressMs >= PROGRESS_INTERVAL_MS) {
            const totalElapsed = Math.round((Date.now() - startMs) / 1000);
            onProgress?.(`Waiting for ComfyUI to load model... (${totalElapsed}s)`);
            lastProgressMs = Date.now();
          }

          await new Promise((r) => setTimeout(r, HEALTH_POLL_INTERVAL_MS));
        }

        throw new Error(
          `LTX container did not become ready within ${HEALTH_POLL_TIMEOUT_MS / 1000}s`,
        );
      } catch (err) {
        this.setState("idle");
        this.recordFailure();
        throw err;
      }
    }, HEALTH_POLL_TIMEOUT_MS + SSH_PROCESS_TIMEOUT_MS);
  }

  // ---- Lifecycle: schedule shutdown ---------------------------------------

  /**
   * Start or reset the idle shutdown timer. After IDLE_TIMEOUT_MS with no
   * activity, the container is shut down.
   */
  scheduleShutdown(): void {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
    }
    log.info(`Idle shutdown scheduled in ${IDLE_TIMEOUT_MS / 1000}s`);
    this._idleTimer = setTimeout(() => {
      this._idleTimer = null;
      log.info("Idle timeout reached, shutting down LTX container");
      this.shutdown().catch((err) => {
        log.error(`Idle shutdown failed: ${getErrorMessage(err)}`);
      });
    }, IDLE_TIMEOUT_MS);
  }

  // ---- Lifecycle: shutdown ------------------------------------------------

  /**
   * Stop the LTX container via SSH docker compose down.
   */
  async shutdown(): Promise<void> {
    return this.withLock("shutdown", async () => {
      if (this._state === "idle" || this._state === "stopping") {
        return;
      }

      this.setState("stopping");

      if (this._idleTimer) {
        clearTimeout(this._idleTimer);
        this._idleTimer = null;
      }

      try {
        // Kill ComfyUI process — use bash prefix for NixOS compatibility,
        // fall back to pkill if stop.sh fails
        const { exitCode, stderr } = await this.sshExec(
          `bash ${LTX_DIR}/stop.sh 2>/dev/null || pkill -f 'python.*main.py.*8188' 2>/dev/null; true`,
        );

        if (exitCode !== 0 && exitCode !== 255) {
          log.warn(`ComfyUI kill exited with ${exitCode}: ${stderr}`);
        }
      } catch (err) {
        log.error(`Shutdown SSH error: ${getErrorMessage(err)}`);
      }

      this.setState("idle");
      log.info("LTX container stopped");

      // Restore heavy containers
      try {
        await this.restoreContainers();
      } catch (err) {
        log.warn(`Failed to restore containers: ${getErrorMessage(err)}`);
      }
    });
  }

  // ---- Adoption -----------------------------------------------------------

  /**
   * Adopt a running container discovered during startup probe.
   */
  adopt(state: "ready" | "busy"): void {
    this.setState(state);
  }

  // ---- Startup recovery ---------------------------------------------------

  /**
   * Check if heavy containers (Ollama, etc.) are stopped and restart them.
   * Called on server startup when ComfyUI is NOT running, to recover from
   * a previous session that stopped containers but crashed before cleanup
   * (e.g., dev server hot-reload losing the in-memory shutdown timer).
   */
  async restoreContainersIfNeeded(): Promise<void> {
    try {
      const { stdout } = await this.sshExec(
        "docker inspect --format '{{.State.Running}}' mindbase-ollama-dev 2>/dev/null",
      );
      if (stdout.trim() === "false") {
        log.warn("Ollama container found stopped — restoring (likely orphaned by previous session)");
        await this.restoreContainers();
      }
    } catch {
      // SSH failed or container doesn't exist — nothing to restore
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton & startup probe
// ---------------------------------------------------------------------------

export const ltxService = new LtxService();

// Startup probe: check if container is already running.
// If ComfyUI is running, adopt it and schedule shutdown.
// If ComfyUI is NOT running, ensure heavy containers (Ollama etc.) are restored
// in case a previous server session stopped them and crashed before cleanup.
ltxService.checkHealth().then((health) => {
  if (health?.status === "ready" || health?.status === "busy") {
    log.info("Adopted running LTX container — scheduling idle shutdown");
    ltxService.adopt(health.status === "busy" ? "busy" : "ready");
    ltxService.scheduleShutdown();
  } else {
    // No LTX running — restore heavy containers if they were left stopped
    fireAndForget(ltxService.restoreContainersIfNeeded(), "ltx-restore-containers");
  }
}).catch(() => {
  // ComfyUI unreachable — restore containers defensively
  fireAndForget(ltxService.restoreContainersIfNeeded(), "ltx-restore-containers");
});
