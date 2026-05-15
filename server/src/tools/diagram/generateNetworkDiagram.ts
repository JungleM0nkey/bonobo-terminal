import { resolve4, resolve6 } from "node:dns/promises";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import type { Host } from "../../services/hosts/types.js";
import { HOST_LOCAL_ID } from "../../services/hosts/seedHostLocal.js";
import { runLocal } from "../../services/metrics/resourceCollector.js";
import { probeHost, probeService } from "../../utils/healthProbe.js";

/** Snapshot all hosts from the capabilities runtime. Returns [] when the
 *  runtime is not initialized (e.g. tests that don't install one). */
function topologyHosts(): Host[] {
  try {
    return getCapabilitiesRuntime().hosts.list();
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface LocalInterface {
  name: string;
  ip: string;
  subnet: string;
  state: "UP" | "DOWN";
}

interface ArpEntry {
  hostname: string;
  ip: string;
  iface: string;
}

interface DockerBridge {
  name: string;
  subnet: string;
  state: "UP" | "DOWN";
}

interface HostProbeResult {
  host: Host;
  reachable: boolean;
  serviceStatus: Map<string, boolean>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Interfaces hidden from the "This Machine" subgraph (virtual / container). */
const VIRTUAL_IFACE_PREFIXES = ["docker", "br-", "veth", "virbr", "lxcbr"] as const;
/** Bridge name prefixes treated as docker-managed (default + compose). */
const DOCKER_BRIDGE_PREFIXES = ["docker", "br-"] as const;

function isVirtualIface(name: string): boolean {
  return VIRTUAL_IFACE_PREFIXES.some((p) => name.startsWith(p));
}

function isDockerBridge(name: string): boolean {
  return DOCKER_BRIDGE_PREFIXES.some((p) => name.startsWith(p));
}

function isIpLiteral(s: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(s) || s.includes(":");
}

/**
 * Probe timeout for the diagram tool. LAN RTT is sub-10ms — 1500ms is still
 * 100x headroom and halves the worst-case wall clock on an unreachable host.
 * Kept local so we don't lower the global default that systemInfo.ts uses.
 */
const PROBE_TIMEOUT_MS = 1500;

/** TTL for the in-handler memo cache (back-to-back calls reuse the result). */
const CACHE_TTL_MS = 5000;

/**
 * Tiny single-slot memo cache. Exported as a factory so tests can drive it
 * deterministically with an injected `now`. Hit only when key matches AND the
 * stored value is younger than `ttlMs` — different keys force a rebuild.
 */
export function makeMemoCache<T>(ttlMs: number) {
  let entry: { key: string; at: number; value: T } | null = null;
  return {
    get(key: string, now: number): T | null {
      if (entry && entry.key === key && now - entry.at < ttlMs) return entry.value;
      return null;
    },
    set(key: string, now: number, value: T): void {
      entry = { key, at: now, value };
    },
    clear(): void {
      entry = null;
    },
  };
}

const memoCache = makeMemoCache<string>(CACHE_TTL_MS);

/**
 * Allowlist label sanitizer. Mermaid labels are wrapped in `["..."]` and may
 * contain `<br/>` for line breaks. Anything outside the allowlist is replaced
 * with `?` to defang prompt-injection vectors from LAN-adjacent attackers
 * (mDNS/DHCP-supplied hostnames flow through this verbatim into the LLM's
 * tool result).
 */
export function sanitize(s: string): string {
  return s.replace(/[^A-Za-z0-9 ._:\-/]/g, "?").slice(0, 64);
}

/**
 * Bijective mermaid id slug. Replaces every non-alphanumeric char with
 * `_<hex>_` so two distinct inputs never collide ("vm-a" vs "vm.a"). Mermaid
 * ids only need to match `[A-Za-z0-9_-]+`; users only see labels, not ids.
 */
export function slug(s: string): string {
  return s.replace(/[^a-zA-Z0-9]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
}

// ---------------------------------------------------------------------------
// Local network data collection
// ---------------------------------------------------------------------------

/**
 * One pass of `ip -br addr show` partitioned into physical interfaces and
 * docker-managed bridges (one shell call instead of two).
 */
async function collectLinkBriefs(): Promise<{
  ifaces: LocalInterface[];
  bridges: DockerBridge[];
}> {
  const raw = await runLocal("ip -br addr show 2>/dev/null || echo ''");
  return parseLinkBriefs(raw);
}

/** Pure parser for `ip -br addr show` output. Exported for tests. */
export function parseLinkBriefs(raw: string): {
  ifaces: LocalInterface[];
  bridges: DockerBridge[];
} {
  const ifaces: LocalInterface[] = [];
  const bridges: DockerBridge[] = [];
  for (const line of raw.split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [name, state, ...addrs] = parts;
    if (name === "lo") continue;
    const ipAddr = addrs.find((a) => a.includes(".") || a.includes(":"));
    if (!ipAddr) continue;
    const up: "UP" | "DOWN" = state.includes("UP") ? "UP" : "DOWN";
    if (isDockerBridge(name)) {
      bridges.push({ name, subnet: ipAddr, state: up });
    } else if (!isVirtualIface(name)) {
      ifaces.push({ name, ip: ipAddr.split("/")[0], subnet: ipAddr, state: up });
    }
  }
  return { ifaces, bridges };
}

/**
 * Neighbor table. Modern Linux exposes both v4 and v6 via `ip neigh show`;
 * `arp -a` is deprecated and IPv4-only but carries PTR-resolved hostnames.
 * We merge both sources by IP, preferring `arp -a`'s hostname when present.
 */
export async function collectArpTable(): Promise<ArpEntry[]> {
  const ipNeighRaw = await runLocal("ip neigh show 2>/dev/null || echo ''");
  const arpRaw = await runLocal("arp -a 2>/dev/null || echo ''");
  return parseNeighborTables(ipNeighRaw, arpRaw);
}

/** Pure merger for `ip neigh show` + `arp -a` output. Exported for tests. */
export function parseNeighborTables(ipNeighRaw: string, arpRaw: string): ArpEntry[] {
  const entries = new Map<string, ArpEntry>();

  // ip neigh:  "192.168.1.1 dev eth0 lladdr ... REACHABLE"
  //            "fe80::1 dev eth0 lladdr ... router REACHABLE"
  for (const line of ipNeighRaw.split("\n")) {
    const m = line.match(/^(\S+)\s+dev\s+(\S+)/);
    if (!m) continue;
    const [, ip, iface] = m;
    if (ip === "0.0.0.0" || ip === "::") continue;
    entries.set(ip, { hostname: "?", ip, iface });
  }

  // arp -a:  "_gateway (192.168.1.1) at aa:.. on eth0"
  for (const line of arpRaw.split("\n")) {
    const m = line.match(/^(\S+)\s+\(([^)]+)\).*on\s+(\S+)/);
    if (!m) continue;
    const [, hostname, ip, iface] = m;
    const existing = entries.get(ip);
    if (existing) existing.hostname = hostname;
    else entries.set(ip, { hostname, ip, iface });
  }

  return [...entries.values()];
}

/**
 * Resolve every registered hostname to its IP set so ARP-table dedupe can
 * match by IP. Hostnames that are already IP literals pass through. DNS
 * failures are silently treated as "no IPs" (the host just won't dedupe).
 */
async function knownHostIps(hosts: Host[]): Promise<Set<string>> {
  const ips = new Set<string>();
  await Promise.all(
    hosts.map(async (h) => {
      if (h.id === HOST_LOCAL_ID) return;
      ips.add(h.hostname);
      if (isIpLiteral(h.hostname)) return;
      const v4 = resolve4(h.hostname).catch(() => [] as string[]);
      const v6 = resolve6(h.hostname).catch(() => [] as string[]);
      for (const ip of [...(await v4), ...(await v6)]) ips.add(ip);
    }),
  );
  return ips;
}

// ---------------------------------------------------------------------------
// Mermaid builder — produces guaranteed-valid syntax
// ---------------------------------------------------------------------------

function buildMermaid(opts: {
  hosts: HostProbeResult[];
  localIfaces: LocalInterface[];
  arpEntries: ArpEntry[];
  dockerBridges: DockerBridge[];
  knownIps: Set<string>;
  includeDocker: boolean;
  includeServices: boolean;
}): string {
  const lines: string[] = ["flowchart TB"];
  const { hosts, localIfaces, arpEntries, dockerBridges, knownIps, includeDocker, includeServices } = opts;

  // Find the local host entry
  const localHost = hosts.find((h) => h.host.id === HOST_LOCAL_ID);
  const localIp =
    localIfaces.find((i) => i.state === "UP" && !isVirtualIface(i.name))?.ip ?? "localhost";

  // Internet + Gateway
  const gateway = arpEntries.find((e) => e.hostname === "_gateway");
  lines.push(`    internet(("Internet"))`);
  if (gateway) {
    lines.push(`    gw["Gateway: ${sanitize(gateway.ip)}"]`);
    lines.push(`    internet --- gw`);
  }

  // Local machine subgraph
  lines.push("");
  lines.push(`    subgraph local_machine["This Machine"]`);
  const localLabel = localHost
    ? `${sanitize(localHost.host.label)}<br/>${sanitize(localIp)}`
    : `Workstation<br/>${sanitize(localIp)}`;
  const hwLine = localHost?.host.hardware ? `<br/>${sanitize(localHost.host.hardware)}` : "";
  lines.push(`        local_node["${localLabel}${hwLine}"]`);

  // Show physical interfaces
  for (const iface of localIfaces) {
    if (isVirtualIface(iface.name)) continue;
    const stateTag = iface.state === "UP" ? "" : " DOWN";
    const ifaceId = `iface_${slug(iface.name)}`;
    lines.push(`        ${ifaceId}["${sanitize(iface.name)}: ${sanitize(iface.subnet)}${stateTag}"]`);
    lines.push(`        local_node --- ${ifaceId}`);
  }
  lines.push(`    end`);

  // Connect gateway to local
  if (gateway) {
    lines.push(`    gw --- local_node`);
  }

  // Remote hosts
  for (const { host, reachable, serviceStatus } of hosts) {
    if (host.id === HOST_LOCAL_ID) continue;
    const statusLabel = reachable ? "ONLINE" : "OFFLINE";
    const hostId = slug(host.id);

    lines.push("");
    lines.push(`    subgraph sg_${hostId}["${sanitize(host.label)}"]`);

    const roleLine = host.role ? `<br/>Role: ${sanitize(host.role)}` : "";
    const osLine = host.os ? `<br/>OS: ${sanitize(host.os)}` : "";
    const hwInfo = host.hardware ? `<br/>${sanitize(host.hardware)}` : "";
    lines.push(
      `        ${hostId}["${sanitize(host.label)}: ${sanitize(host.hostname)}<br/>${statusLabel}${roleLine}${osLine}${hwInfo}"]`,
    );

    if (includeServices && host.services.length > 0) {
      for (const svc of host.services) {
        const name = svc.displayName ?? svc.providerId;
        const svcId = `${hostId}_svc_${slug(name)}`;
        const svcUp = serviceStatus.get(name);
        const svcStatus = svcUp === true ? "UP" : svcUp === false ? "DOWN" : "";
        const tail = svcStatus ? ` ${svcStatus}` : "";
        lines.push(`        ${svcId}["${sanitize(name)} :${svc.port}${tail}"]`);
        lines.push(`        ${hostId} --- ${svcId}`);
      }
    }

    lines.push(`    end`);
    lines.push(`    local_node -.- ${hostId}`);
  }

  // Docker bridges
  if (includeDocker && dockerBridges.length > 0) {
    lines.push("");
    lines.push(`    subgraph docker_nets["Docker Networks"]`);
    for (const bridge of dockerBridges) {
      const bridgeId = `docker_${slug(bridge.name)}`;
      const stateTag = bridge.state === "UP" ? "" : " DOWN";
      lines.push(`        ${bridgeId}["${sanitize(bridge.name)}<br/>${sanitize(bridge.subnet)}${stateTag}"]`);
    }
    lines.push(`    end`);
    lines.push(`    local_node --- docker_nets`);
  }

  // ARP neighbors (exclude gateway and known hosts, dedup by IP)
  if (gateway) knownIps.add(gateway.ip);
  const unknownArp = arpEntries.filter((e) => !knownIps.has(e.ip) && e.hostname !== "_gateway");

  if (unknownArp.length > 0) {
    lines.push("");
    lines.push(`    subgraph other_devices["Other Devices on LAN"]`);
    const seen = new Set<string>();
    for (const entry of unknownArp) {
      if (seen.has(entry.ip)) continue;
      seen.add(entry.ip);
      const devId = `dev_${slug(entry.ip)}`;
      const label =
        entry.hostname && entry.hostname !== "?"
          ? `${sanitize(entry.hostname)}<br/>${sanitize(entry.ip)}`
          : sanitize(entry.ip);
      lines.push(`        ${devId}["${label}"]`);
    }
    lines.push(`    end`);
    lines.push(`    local_node -.- other_devices`);
  }

  // Styling
  lines.push("");
  lines.push(`    style internet fill:#4a90d9,stroke:#2a5a8a,color:#fff`);
  if (gateway) {
    lines.push(`    style gw fill:#f9a825,stroke:#c17900,color:#000`);
  }
  lines.push(`    style local_node fill:#3b82f6,stroke:#1e40af,color:#fff`);
  for (const { host, reachable } of hosts) {
    if (host.id === HOST_LOCAL_ID) continue;
    const hostId = slug(host.id);
    if (reachable) {
      lines.push(`    style ${hostId} fill:#14b8a6,stroke:#0d9488,color:#fff`);
    } else {
      lines.push(`    style ${hostId} fill:#ef4444,stroke:#b91c1c,color:#fff`);
    }
  }

  return lines.join("\n");
}

// Exported for tests; not part of the tool surface.
export { buildMermaid };

// ---------------------------------------------------------------------------
// Tool handler
// ---------------------------------------------------------------------------

interface DiagramArgs {
  include_docker?: boolean;
  include_services?: boolean;
}

/**
 * Build the diagram for one set of flags. Pipelined: each host's probe drives
 * its own service-probe wave, so a slow/unreachable host no longer blocks
 * service probes on healthy hosts (worst case 6s → ~1.5s on the slow path).
 */
export async function generateNetworkDiagram(
  args: DiagramArgs,
  now: number = Date.now(),
): Promise<string> {
  const includeDocker = args.include_docker !== false;
  const includeServices = args.include_services !== false;

  const cacheKey = `${includeDocker}:${includeServices}`;
  const hit = memoCache.get(cacheKey, now);
  if (hit) return hit;

  // Per-host pipeline: probe host → if reachable, fan out service probes.
  // Each host's chain is independent; the outer Promise.all bounds wall clock
  // by the slowest single host (not slowest host + slowest service).
  const topologySnapshot = topologyHosts();
  const hostPipelines: Promise<HostProbeResult>[] = topologySnapshot.map(async (host) => {
    const reachable = await probeHost(host, PROBE_TIMEOUT_MS);
    const serviceStatus = new Map<string, boolean>();
    if (reachable && includeServices && host.id !== HOST_LOCAL_ID) {
      await Promise.allSettled(
        host.services
          .filter((s) => s.healthPath)
          .map((s) =>
            probeService(host.hostname, s.port, s.healthPath, PROBE_TIMEOUT_MS).then((up) => {
              serviceStatus.set(s.displayName ?? s.providerId, up);
            }),
          ),
      );
    }
    return { host, reachable, serviceStatus };
  });

  const [linkBriefs, arpEntries, knownIps, hostData] = await Promise.all([
    collectLinkBriefs(),
    collectArpTable(),
    knownHostIps(topologySnapshot),
    Promise.all(hostPipelines),
  ]);
  const { ifaces: localIfaces, bridges: dockerBridges } = linkBriefs;

  const mermaid = buildMermaid({
    hosts: hostData,
    localIfaces,
    arpEntries,
    dockerBridges,
    knownIps,
    includeDocker,
    includeServices,
  });

  const output = `Here is the network diagram:\n\n\`\`\`mermaid\n${mermaid}\n\`\`\``;
  memoCache.set(cacheKey, now, output);
  return output;
}

registerTool("generate_network_diagram", (args) => generateNetworkDiagram(args as DiagramArgs));
