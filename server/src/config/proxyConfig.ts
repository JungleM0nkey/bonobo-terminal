/**
 * Proxy configuration — per-app HTTP proxy for outbound requests.
 *
 * When a proxy URL is set, outbound fetch() calls to public internet
 * targets include Bun's native `proxy` option. Private/LAN targets
 * (localhost, 192.168.x.x, 10.x.x.x, 172.16-31.x.x) are always direct.
 *
 * Proxy endpoints are local socat mTLS tunnels (systemd user services)
 * that present client certificates to VPS socat TLS listeners, which
 * forward to wireproxy/ProtonVPN per region.
 *
 * Persisted to ~/.bonobo-terminal/proxy-config.json.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { USER_DATA_DIR } from "./paths.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("proxy-config");

const CONFIG_PATH = join(USER_DATA_DIR, "proxy-config.json");

// ---------------------------------------------------------------------------
// Region presets (local socat mTLS tunnels -> VPS -> ProtonVPN)
// ---------------------------------------------------------------------------

export interface ProxyRegion {
  id: string;
  label: string;
  url: string;
}

export const PROXY_REGIONS: ProxyRegion[] = [
  { id: "us", label: "US (Phoenix)", url: "http://127.0.0.1:18080" },
  { id: "ca", label: "CA (Montreal)", url: "http://127.0.0.1:18081" },
  { id: "nl", label: "NL (Amsterdam)", url: "http://127.0.0.1:18082" },
];

// ---------------------------------------------------------------------------
// Config shape
// ---------------------------------------------------------------------------

interface ProxyConfig {
  proxyUrl: string | null;
}

let cached: ProxyConfig | null = null;

function load(): ProxyConfig {
  if (cached) return cached;
  try {
    if (existsSync(CONFIG_PATH)) {
      const raw = readFileSync(CONFIG_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      cached = { proxyUrl: parsed.proxyUrl ?? null };
      return cached;
    }
  } catch (err) {
    log.warn(`Failed to load proxy config: ${err}`);
  }
  cached = { proxyUrl: null };
  return cached;
}

function save(config: ProxyConfig): void {
  const dir = dirname(CONFIG_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = CONFIG_PATH + ".tmp";
  writeFileSync(tmp, JSON.stringify(config, null, 2));
  renameSync(tmp, CONFIG_PATH);
  cached = config;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Get the currently configured proxy URL, or null if disabled. */
export function getProxyUrl(): string | null {
  return load().proxyUrl;
}

/** Set the proxy URL. Pass null or empty string to disable. */
export function setProxyUrl(url: string | null): void {
  save({ proxyUrl: url?.trim() || null });
  log.info(`Proxy URL ${url ? `set to ${url}` : "cleared"}`);
}

/** Get the full proxy config for API responses. */
export function getProxyConfig(): { proxyUrl: string | null; regions: ProxyRegion[] } {
  const config = load();
  return { proxyUrl: config.proxyUrl, regions: PROXY_REGIONS };
}

/**
 * Get the proxy URL to use for a given target URL.
 * Returns undefined if no proxy configured or target is a private/LAN address.
 * All public internet traffic uses the proxy when enabled.
 */
export function getProxyForUrl(url: string, _category?: string): string | undefined {
  const config = load();
  if (!config.proxyUrl) return undefined;
  if (isPrivateTarget(url)) return undefined;
  return config.proxyUrl;
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

/**
 * Test proxy connectivity by fetching a known endpoint through the proxy.
 * Returns { ok, ip, latencyMs, error }.
 */
export async function testProxyHealth(proxyUrl: string): Promise<{
  ok: boolean;
  ip?: string;
  latencyMs?: number;
  error?: string;
}> {
  const start = Date.now();
  try {
    const res = await fetch("https://ipinfo.io/json", {
      signal: AbortSignal.timeout(10_000),
      proxy: proxyUrl,
    } as RequestInit);

    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }

    const data = (await res.json()) as { ip?: string; city?: string; country?: string };
    return {
      ok: true,
      ip: data.ip,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - start,
    };
  }
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Check if a URL targets a private/LAN address that should bypass the proxy. */
function isPrivateTarget(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    const h = hostname.replace(/^\[|\]$/g, ""); // strip IPv6 brackets

    // IPv4 loopback + unspecified + link-local
    if (h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0") return true;
    if (h.startsWith("169.254.")) return true; // link-local / cloud metadata

    // IPv4 private ranges
    if (h.startsWith("192.168.") || h.startsWith("10.")) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;

    // Decimal/hex encoded IPv4 (e.g. 0x7f000001, 2130706433)
    if (/^0x[0-9a-f]+$/i.test(h) || /^\d{5,}$/.test(h)) return true;

    // IPv6 loopback, link-local, ULA
    if (h === "::1") return true;
    if (h.toLowerCase().startsWith("fe80") || h.startsWith("fd") || h.startsWith("fc")) return true;

    // IPv4-mapped IPv6 (e.g. ::ffff:192.168.1.1)
    const v4mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4mapped) return isPrivateTarget(`http://${v4mapped[1]}`);

    return false;
  } catch {
    return false;
  }
}
