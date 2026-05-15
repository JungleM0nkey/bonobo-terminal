import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { resolveCapabilityBaseUrl } from "../capabilities/resolveUrl.js";

export const LTX_PORT = 8188;

/**
 * Resolve the LTX/ComfyUI host (bare hostname for SSH operations).
 * Reads the video-gen binding's host at call time, so the binding can
 * change without a restart. Returns "" when unbound.
 */
export function getLtxHost(): string {
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get("video-gen");
    if (!binding) return "";
    const host = rt.hosts.get(binding.hostId);
    return host?.hostname ?? "";
  } catch {
    return "";
  }
}

/**
 * Resolve the LTX/ComfyUI HTTP base URL. Lazy-resolves from the video-gen
 * binding on every call so binding changes (or late env-bootstrap) take
 * effect without a restart. Falls back to the bare host:port when the
 * service shape isn't found, and returns an empty string when unbound.
 */
export function getLtxBaseUrl(): string {
  if (process.env.COMFYUI_URL) return process.env.COMFYUI_URL;
  const url = resolveCapabilityBaseUrl("video-gen");
  if (url) return url;
  const host = getLtxHost();
  return host ? `http://${host}:${LTX_PORT}` : "";
}

/**
 * Resolve the SSH alias for the video-gen host. Returns host.sshAlias when
 * set (operators add it to hosts.json to keep `~/.ssh/config` lookups
 * working), falls back to host.hostname, and returns "" when unbound or the
 * runtime is dormant. Mirrors getLtxHost — same try/catch, same null guards.
 */
export function getLtxSshAlias(): string {
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get("video-gen");
    if (!binding) return "";
    const host = rt.hosts.get(binding.hostId);
    if (!host) return "";
    return host.sshAlias ?? host.hostname ?? "";
  } catch {
    return "";
  }
}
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
