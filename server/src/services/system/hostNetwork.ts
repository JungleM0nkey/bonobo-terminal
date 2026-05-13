/**
 * Host network info collector — interfaces (ip/cidr/state), default
 * gateway, and resolver nameservers. Used by `GET /api/system/host-network`
 * to power the "Host Network" tree section above SSH Hosts in the
 * Settings → Network tab.
 *
 * Shells out via `runLocal` for `ip` and reads `/etc/resolv.conf` directly.
 * Linux-only; macOS callers will get an empty payload (commands missing).
 * Cached in-memory for `CACHE_TTL_MS` so the panel polling at 60s doesn't
 * re-spawn `ip` for every hot client re-render.
 */

import { hostname as osHostname } from "os";
import { runLocal } from "../metrics/resourceCollector.js";
import { parseLinkBriefs } from "../../tools/diagram/generateNetworkDiagram.js";

export interface HostNetworkInterface {
  /** Interface name (e.g. "eth0", "wlan0"). */
  name: string;
  /** IPv4 in CIDR-less form. Null when the interface only carries IPv6
   *  (rare on desktops; tracked so the UI can render an IPv6-only badge). */
  ipv4: string | null;
  /** Full address+prefix as `ip -br addr` reports it (e.g. "192.168.1.5/24").
   *  Null when no v4 address is bound. */
  cidr: string | null;
  /** UP / DOWN per the link state — UP doesn't guarantee reachability,
   *  just that the kernel considers the interface administratively up. */
  state: "UP" | "DOWN";
}

export interface HostNetworkPayload {
  /** `os.hostname()` — useful as the section subtitle and for comparing
   *  against backend distroDetector output. */
  hostname: string;
  interfaces: HostNetworkInterface[];
  /** Default route. Null when no `default via` line is found (e.g. an
   *  air-gapped host or a misconfigured route table). */
  gateway: { ip: string; iface: string } | null;
  /** Nameservers in the order they appear in /etc/resolv.conf. */
  dns: string[];
}

const CACHE_TTL_MS = 5_000;
let cache: { at: number; payload: HostNetworkPayload } | null = null;

/**
 * Parse `ip route show default` output. Picks the first `default via …`
 * line — multi-homed setups with multiple defaults exist but the UI only
 * shows one, so we keep the lowest-metric (first-listed) entry.
 *
 * Sample line: `default via 192.168.1.1 dev eth0 proto dhcp metric 100`
 */
export function parseDefaultRoute(raw: string): HostNetworkPayload["gateway"] {
  for (const line of raw.split("\n")) {
    const m = line.match(/^default\s+via\s+(\S+)\s+dev\s+(\S+)/);
    if (m) return { ip: m[1], iface: m[2] };
  }
  return null;
}

/**
 * Parse `/etc/resolv.conf` for `nameserver X.X.X.X` lines, skipping
 * comments + duplicates. `127.0.0.53` (the systemd-resolved stub) is kept
 * as-is — it's signal that resolution goes through systemd-resolved rather
 * than a configured upstream. A future iteration can call `resolvectl
 * status` to surface the real upstream chain when the stub is present.
 */
export function parseResolvConf(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    const m = trimmed.match(/^nameserver\s+(\S+)/);
    if (!m) continue;
    const ip = m[1];
    if (seen.has(ip)) continue;
    seen.add(ip);
    out.push(ip);
  }
  return out;
}

/** Strip the `/24` suffix safely so we can render the bare IPv4. Returns
 *  null when the input has no v4-like address part. */
function splitCidr(cidr: string | null): { ipv4: string | null; cidr: string | null } {
  if (!cidr) return { ipv4: null, cidr: null };
  // parseLinkBriefs only sets `subnet` when it found *some* address; an
  // IPv6-only iface still goes here, so guard against ":" being present.
  if (cidr.includes(":") && !cidr.includes(".")) return { ipv4: null, cidr };
  const [ip] = cidr.split("/");
  return { ipv4: ip || null, cidr };
}

/**
 * One pass over `ip` + resolv.conf. Cheap (~10–30ms cold; cached after).
 * Caller is the route handler; client polls at 60s so the cache mostly
 * deduplicates simultaneous tab-switch reads.
 */
export async function getHostNetwork(): Promise<HostNetworkPayload> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.payload;

  const [linkRaw, routeRaw, resolvRaw] = await Promise.all([
    runLocal("ip -br addr show 2>/dev/null || echo ''"),
    runLocal("ip route show default 2>/dev/null || echo ''"),
    // Bun.file.text() is friendlier than runLocal for static files — same
    // result but no subprocess spawn.
    Bun.file("/etc/resolv.conf").text().catch(() => ""),
  ]);

  const { ifaces } = parseLinkBriefs(linkRaw);
  const interfaces: HostNetworkInterface[] = ifaces.map((iface) => {
    const { ipv4, cidr } = splitCidr(iface.subnet);
    return {
      name: iface.name,
      ipv4,
      cidr,
      state: iface.state,
    };
  });

  const payload: HostNetworkPayload = {
    hostname: osHostname(),
    interfaces,
    gateway: parseDefaultRoute(routeRaw),
    dns: parseResolvConf(resolvRaw),
  };

  cache = { at: Date.now(), payload };
  return payload;
}

/** Drop the cache. Currently unused at runtime; exported for tests. */
export function __resetHostNetworkCacheForTest(): void {
  cache = null;
}
