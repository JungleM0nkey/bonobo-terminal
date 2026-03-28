import { registerTool } from "../services/toolExecutor.js";
import { NETWORK_HOSTS } from "../config/networkRegistry.js";
import type { NetworkHost, NetworkService } from "../config/networkRegistry.js";
import { runLocal } from "../services/resourceCollector.js";
import { sshManager } from "../services/sshManager.js";

// ---------------------------------------------------------------------------
// Health probes (lightweight, 3s timeout)
// ---------------------------------------------------------------------------

const PROBE_TIMEOUT_MS = 3000;

async function probeHttp(hostname: string, port: number, path: string): Promise<boolean> {
  try {
    const res = await fetch(`http://${hostname}:${port}${path}`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return res.ok || res.status === 405;
  } catch {
    return false;
  }
}

async function probeHost(host: NetworkHost): Promise<boolean> {
  if (host.id === "local") return true;
  const probeable = host.services.find((s) => s.healthPath);
  if (probeable) return probeHttp(host.hostname, probeable.port, probeable.healthPath!);
  const conns = sshManager.listConnections();
  return conns.some((c) => c.state === "connected" && (c.host === host.id || c.hostname === host.hostname));
}

async function probeService(hostname: string, svc: NetworkService): Promise<boolean> {
  if (!svc.healthPath) return false;
  return probeHttp(hostname, svc.port, svc.healthPath);
}

// ---------------------------------------------------------------------------
// Local network data collection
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

async function collectLocalInterfaces(): Promise<LocalInterface[]> {
  const raw = await runLocal("ip -br addr show 2>/dev/null || echo ''");
  const ifaces: LocalInterface[] = [];
  for (const line of raw.split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [name, state, ...addrs] = parts;
    if (name === "lo") continue;
    const ipAddr = addrs.find((a) => a.includes("."));
    if (!ipAddr) continue;
    ifaces.push({
      name,
      ip: ipAddr.split("/")[0],
      subnet: ipAddr,
      state: state.includes("UP") ? "UP" : "DOWN",
    });
  }
  return ifaces;
}

async function collectArpTable(): Promise<ArpEntry[]> {
  const raw = await runLocal("arp -a 2>/dev/null || echo ''");
  const entries: ArpEntry[] = [];
  for (const line of raw.split("\n")) {
    const match = line.match(/^(\S+)\s+\((\d+\.\d+\.\d+\.\d+)\).*on\s+(\S+)/);
    if (match) {
      entries.push({ hostname: match[1], ip: match[2], iface: match[3] });
    }
  }
  return entries;
}

async function collectDockerBridges(): Promise<DockerBridge[]> {
  const raw = await runLocal("ip -br addr show type bridge 2>/dev/null || echo ''");
  const bridges: DockerBridge[] = [];
  for (const line of raw.split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [name, state, ...addrs] = parts;
    const ipAddr = addrs.find((a) => a.includes("."));
    if (!ipAddr) continue;
    bridges.push({
      name,
      subnet: ipAddr,
      state: state.includes("UP") ? "UP" : "DOWN",
    });
  }
  return bridges;
}

// ---------------------------------------------------------------------------
// Mermaid builder — produces guaranteed-valid syntax
// ---------------------------------------------------------------------------

/** Sanitize a string for use inside mermaid node labels (no quotes/brackets) */
function sanitize(s: string): string {
  return s.replace(/["\[\]{}()<>|]/g, "").replace(/&/g, "and");
}

function buildMermaid(opts: {
  hosts: Array<{
    host: NetworkHost;
    reachable: boolean;
    serviceStatus: Map<string, boolean>;
  }>;
  localIfaces: LocalInterface[];
  arpEntries: ArpEntry[];
  dockerBridges: DockerBridge[];
  includeDocker: boolean;
  includeServices: boolean;
}): string {
  const lines: string[] = ["flowchart TB"];
  const { hosts, localIfaces, arpEntries, dockerBridges, includeDocker, includeServices } = opts;

  // Find the local host entry
  const localHost = hosts.find((h) => h.host.id === "local");
  const localIp = localIfaces.find((i) => i.state === "UP" && !i.name.startsWith("docker") && !i.name.startsWith("br-") && !i.name.startsWith("veth"))?.ip ?? "localhost";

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
    if (iface.name.startsWith("docker") || iface.name.startsWith("br-") || iface.name.startsWith("veth")) continue;
    const stateTag = iface.state === "UP" ? "" : " DOWN";
    lines.push(`        iface_${iface.name.replace(/[^a-zA-Z0-9]/g, "_")}["${sanitize(iface.name)}: ${sanitize(iface.subnet)}${stateTag}"]`);
    lines.push(`        local_node --- iface_${iface.name.replace(/[^a-zA-Z0-9]/g, "_")}`);
  }
  lines.push(`    end`);

  // Connect gateway to local
  if (gateway) {
    lines.push(`    gw --- local_node`);
  }

  // Remote hosts
  for (const { host, reachable, serviceStatus } of hosts) {
    if (host.id === "local") continue;
    const statusEmoji = reachable ? "ONLINE" : "OFFLINE";
    const hostId = host.id.replace(/[^a-zA-Z0-9]/g, "_");

    lines.push("");
    lines.push(`    subgraph sg_${hostId}["${sanitize(host.label)}"]`);

    const roleLine = host.role ? `<br/>Role: ${sanitize(host.role)}` : "";
    const osLine = host.os ? `<br/>OS: ${sanitize(host.os)}` : "";
    const hwInfo = host.hardware ? `<br/>${sanitize(host.hardware)}` : "";
    lines.push(`        ${hostId}["${sanitize(host.label)}: ${sanitize(host.hostname)}<br/>${statusEmoji}${roleLine}${osLine}${hwInfo}"]`);

    if (includeServices && host.services.length > 0) {
      for (const svc of host.services) {
        const svcId = `${hostId}_svc_${svc.name.replace(/[^a-zA-Z0-9]/g, "_")}`;
        const svcUp = serviceStatus.get(svc.name);
        const svcStatus = svcUp === true ? "UP" : svcUp === false ? "DOWN" : "";
        lines.push(`        ${svcId}["${sanitize(svc.name)} :${svc.port} ${svcStatus}"]`);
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
      const bridgeId = `docker_${bridge.name.replace(/[^a-zA-Z0-9]/g, "_")}`;
      const stateTag = bridge.state === "UP" ? "" : " DOWN";
      lines.push(`        ${bridgeId}["${sanitize(bridge.name)}<br/>${sanitize(bridge.subnet)}${stateTag}"]`);
    }
    lines.push(`    end`);
    lines.push(`    local_node --- docker_nets`);
  }

  // ARP neighbors (exclude gateway and known hosts)
  const knownIps = new Set(hosts.filter((h) => h.host.id !== "local").map((h) => h.host.hostname));
  if (gateway) knownIps.add(gateway.ip);
  const unknownArp = arpEntries.filter((e) => !knownIps.has(e.ip) && e.hostname !== "_gateway");

  if (unknownArp.length > 0) {
    lines.push("");
    lines.push(`    subgraph other_devices["Other Devices on LAN"]`);
    const seen = new Set<string>();
    for (const entry of unknownArp) {
      if (seen.has(entry.ip)) continue;
      seen.add(entry.ip);
      const devId = `dev_${entry.ip.replace(/\./g, "_")}`;
      const label = entry.hostname !== "?" ? `${sanitize(entry.hostname)}<br/>${sanitize(entry.ip)}` : sanitize(entry.ip);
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
    if (host.id === "local") continue;
    const hostId = host.id.replace(/[^a-zA-Z0-9]/g, "_");
    if (reachable) {
      lines.push(`    style ${hostId} fill:#14b8a6,stroke:#0d9488,color:#fff`);
    } else {
      lines.push(`    style ${hostId} fill:#ef4444,stroke:#b91c1c,color:#fff`);
    }
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Tool handler
// ---------------------------------------------------------------------------

registerTool("generate_network_diagram", async (args) => {
  const includeDocker = args.include_docker !== false;
  const includeServices = args.include_services !== false;

  // Collect everything in parallel
  const [localIfaces, arpEntries, dockerBridges, ...probeResults] = await Promise.all([
    collectLocalInterfaces(),
    collectArpTable(),
    includeDocker ? collectDockerBridges() : Promise.resolve([]),
    ...NETWORK_HOSTS.map((h) => probeHost(h)),
  ]);

  // Probe individual services for reachable hosts
  const hostData: Array<{
    host: NetworkHost;
    reachable: boolean;
    serviceStatus: Map<string, boolean>;
  }> = [];

  const serviceProbePromises: Promise<void>[] = [];

  for (let i = 0; i < NETWORK_HOSTS.length; i++) {
    const host = NETWORK_HOSTS[i];
    const reachable = probeResults[i];
    const serviceStatus = new Map<string, boolean>();

    if (reachable && includeServices && host.id !== "local") {
      for (const svc of host.services) {
        if (svc.healthPath) {
          serviceProbePromises.push(
            probeService(host.hostname, svc).then((up) => {
              serviceStatus.set(svc.name, up);
            }),
          );
        }
      }
    }

    hostData.push({ host, reachable, serviceStatus });
  }

  await Promise.allSettled(serviceProbePromises);

  const mermaid = buildMermaid({
    hosts: hostData,
    localIfaces,
    arpEntries,
    dockerBridges,
    includeDocker,
    includeServices,
  });

  return `Here is the network diagram:\n\n\`\`\`mermaid\n${mermaid}\n\`\`\``;
});
