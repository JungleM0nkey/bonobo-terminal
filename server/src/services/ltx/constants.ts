import { MELMBOX_HOST } from "../../config/networkRegistry.js";

export const LTX_HOST = MELMBOX_HOST;
export const LTX_PORT = 8188;
export const LTX_BASE_URL = `http://${LTX_HOST}:${LTX_PORT}`;
export const MELMBOX_SSH = "melmbox";
export const LTX_DIR = "/mnt/fast/comfyui";
export const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
export const HEALTH_POLL_INTERVAL_MS = 3000;
export const HEALTH_POLL_TIMEOUT_MS = 120_000;
export const SSH_CONNECT_TIMEOUT = 10;
export const SSH_PROCESS_TIMEOUT_MS = 30_000;
export const MAX_FAILURES = 3;
export const FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const VRAM_THRESHOLD_MB = 4096;
export const VRAM_MAX_AFTER_UNLOAD_MB = 6144;
export const OLLAMA_PORT = 11434;
export const RAM_MIN_AVAILABLE_MB = 8192; // Require at least 8 GB available RAM before starting

// Docker containers to stop/start on melmbox for RAM headroom.
// The text encoder runs on CPU and needs ~11 GB RAM.
// Override via LTX_HEAVY_CONTAINERS env var (comma-separated).
const HEAVY_CONTAINERS_DEFAULT =
  "mindbase-ollama-dev,jellyfin,clamav,clamav-web,selenium-hub,selenium-chrome,selenium-firefox,docling,playwright-chrome";
export const HEAVY_CONTAINERS = (process.env.LTX_HEAVY_CONTAINERS ?? HEAVY_CONTAINERS_DEFAULT)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
