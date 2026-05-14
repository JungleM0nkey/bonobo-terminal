import { createLogger } from "../../utils/logger.js";
import {
  getLtxHost,
  HEAVY_CONTAINERS,
  OLLAMA_PORT,
  RAM_MIN_AVAILABLE_MB,
  VRAM_MAX_AFTER_UNLOAD_MB,
  VRAM_THRESHOLD_MB,
} from "./constants.js";
import { sshExec } from "./ssh.js";

const log = createLogger("ltx-service");

// ---- RAM management (stop/start heavy containers) ----------------------

/**
 * Stop heavy Docker containers on melmbox to free RAM for the text encoder.
 * The Gemma text encoder runs on CPU and needs ~11 GB RAM.
 */
export async function freeRam(): Promise<void> {
  const containerList = HEAVY_CONTAINERS.join(" ");
  log.info(`Stopping heavy containers for RAM headroom: ${containerList}`);
  const { exitCode } = await sshExec(
    `docker stop ${containerList} 2>/dev/null; true`,
  );
  if (exitCode !== 0 && exitCode !== 255) {
    log.warn("Some containers may not have stopped");
  }
}

/**
 * Restart previously stopped containers after ComfyUI shuts down.
 */
export async function restoreContainers(): Promise<void> {
  const containerList = HEAVY_CONTAINERS.join(" ");
  log.info(`Restarting containers: ${containerList}`);
  await sshExec(`docker start ${containerList} 2>/dev/null; true`);
}

// ---- VRAM pre-flight ----------------------------------------------------

/**
 * Check GPU VRAM on melmbox. If usage exceeds the threshold, attempt to
 * unload Ollama models. Throws if VRAM remains above the hard limit.
 */
export async function checkVram(): Promise<void> {
  const parseVramMb = (raw: string): number => {
    // nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits
    // returns e.g. "1234" (MiB)
    const val = parseInt(raw, 10);
    return Number.isNaN(val) ? 0 : val;
  };

  const queryVram = async (): Promise<number> => {
    const { stdout, exitCode } = await sshExec(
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
    const ltxHost = getLtxHost();
    if (ltxHost) {
      await fetch(`http://${ltxHost}:${OLLAMA_PORT}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "", keep_alive: 0 }),
        signal: AbortSignal.timeout(5000),
      });
    } else {
      log.warn("video-gen capability unbound — skipping Ollama unload");
    }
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
export async function checkRam(): Promise<void> {
  const { stdout, exitCode } = await sshExec(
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
