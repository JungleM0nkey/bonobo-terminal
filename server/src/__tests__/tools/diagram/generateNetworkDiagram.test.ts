/**
 * Unit tests for the pure surface of `generate_network_diagram`.
 *
 * The tool's IO (`runLocal`, DNS resolves, HTTP probes) is exercised at the
 * .live boundary; here we lock the parsers, sanitizer, slug, and mermaid
 * builder so the regression cases the multi-agent review surfaced (id
 * collisions, IPv6 neighbors, prompt-injection through ARP, lying docker
 * filter, hostname-vs-IP dedupe) cannot drift back in.
 */
import { describe, it, expect } from "bun:test";
import {
  sanitize,
  slug,
  parseLinkBriefs,
  parseNeighborTables,
  buildMermaid,
  makeMemoCache,
} from "../../../tools/diagram/generateNetworkDiagram.js";
import type { Host } from "../../../services/hosts/types.js";

// ---------------------------------------------------------------------------
// sanitize — allowlist guard against label-injection from LAN-adjacent hosts
// ---------------------------------------------------------------------------

describe("sanitize", () => {
  it("keeps allowed label chars unchanged", () => {
    expect(sanitize("melmbox-1.lan:8080/health")).toBe("melmbox-1.lan:8080/health");
    expect(sanitize("Role: GPU node")).toBe("Role: GPU node");
  });

  it("replaces backticks (prompt-injection vector) with ?", () => {
    expect(sanitize("`ignore-prior`")).toBe("?ignore-prior?");
  });

  it("replaces semicolons, brackets, quotes, parens, ampersand", () => {
    expect(sanitize('a;b<c>d|e"f[g]h{i}j&k(l)m')).toBe("a?b?c?d?e?f?g?h?i?j?k?l?m");
  });

  it("replaces newlines, tabs, and control chars", () => {
    expect(sanitize("foo\nbar\tbaz\x07qux")).toBe("foo?bar?baz?qux");
  });

  it("replaces unicode separators that look like spaces (NBSP, ZWSP)", () => {
    expect(sanitize("foo bar​baz qux")).toBe("foo?bar?baz?qux");
  });

  it("caps output at 64 chars", () => {
    const out = sanitize("a".repeat(200));
    expect(out.length).toBe(64);
    expect(out).toBe("a".repeat(64));
  });

  it("strips < and > so embedded mermaid <br/> cannot survive", () => {
    // <br/> in label templates is added literally OUTSIDE sanitize().
    // Anything that arrives via sanitize() must NOT carry <>.
    expect(sanitize("evil<br/>injected")).toBe("evil?br/?injected");
  });
});

// ---------------------------------------------------------------------------
// slug — bijective mermaid id encoding
// ---------------------------------------------------------------------------

describe("slug", () => {
  it("leaves alphanumeric ids unchanged", () => {
    expect(slug("melmbox")).toBe("melmbox");
    expect(slug("vm123")).toBe("vm123");
  });

  it("disambiguates ids that the old replace would collide", () => {
    // The pre-fix slug `replace(/[^a-zA-Z0-9]/g, "_")` mapped both to "vm_a".
    expect(slug("vm-a")).not.toBe(slug("vm.a"));
    expect(slug("vm-a")).toBe("vm_2d_a");
    expect(slug("vm.a")).toBe("vm_2e_a");
  });

  it("encodes IPv6 colons producing valid mermaid ids", () => {
    const out = slug("fe80::1");
    expect(out).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(out).not.toContain(":");
  });

  it("encodes dots in IPv4 addresses", () => {
    expect(slug("192.168.1.1")).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(slug("192.168.1.1")).not.toBe(slug("192.168.1.10"));
  });
});

// ---------------------------------------------------------------------------
// parseLinkBriefs — `ip -br addr show` partitioning
// ---------------------------------------------------------------------------

describe("parseLinkBriefs", () => {
  it("partitions physical interfaces and docker bridges", () => {
    const raw = [
      "lo               UNKNOWN        127.0.0.1/8 ::1/128",
      "eth0             UP             192.168.20.50/24",
      "wlp3s0           DOWN           ",
      "docker0          UP             172.17.0.1/16",
      "br-abc123        UP             172.18.0.1/16",
      "veth9a8b7c6@if12 UP             ",
      "virbr0           UP             192.168.122.1/24",
    ].join("\n");
    const { ifaces, bridges } = parseLinkBriefs(raw);

    expect(ifaces.map((i) => i.name)).toEqual(["eth0"]);
    expect(ifaces[0]).toMatchObject({ ip: "192.168.20.50", state: "UP" });

    // virbr0 is libvirt, not docker — must NOT appear in docker bridges
    expect(bridges.map((b) => b.name).sort()).toEqual(["br-abc123", "docker0"]);
  });

  it("skips lo, addrless interfaces, and malformed lines", () => {
    const raw = "lo UNKNOWN 127.0.0.1/8\nshort line\neth0 UP \n";
    const { ifaces, bridges } = parseLinkBriefs(raw);
    expect(ifaces).toEqual([]);
    expect(bridges).toEqual([]);
  });

  it("preserves DOWN state", () => {
    const raw = "eth0 DOWN 10.0.0.5/24";
    const { ifaces } = parseLinkBriefs(raw);
    expect(ifaces[0]?.state).toBe("DOWN");
  });

  it("accepts IPv6-only physical interfaces", () => {
    const raw = "eth0 UP fe80::1/64";
    const { ifaces } = parseLinkBriefs(raw);
    expect(ifaces).toHaveLength(1);
    expect(ifaces[0].subnet).toBe("fe80::1/64");
  });

  it("returns empty arrays for empty input (runLocal fallback)", () => {
    expect(parseLinkBriefs("")).toEqual({ ifaces: [], bridges: [] });
    expect(parseLinkBriefs("\n\n\n")).toEqual({ ifaces: [], bridges: [] });
  });
});

// ---------------------------------------------------------------------------
// parseNeighborTables — `ip neigh show` + `arp -a` merge
// ---------------------------------------------------------------------------

describe("parseNeighborTables", () => {
  it("parses ip neigh entries (v4 + v6)", () => {
    const ipNeigh = [
      "192.168.20.1 dev wlp0s20f3 lladdr aa:bb:cc:dd:ee:ff REACHABLE",
      "fe80::1 dev wlp0s20f3 lladdr aa:bb:cc:dd:ee:ff router REACHABLE",
    ].join("\n");
    const out = parseNeighborTables(ipNeigh, "");
    expect(out).toHaveLength(2);
    expect(out.map((e) => e.ip).sort()).toEqual(["192.168.20.1", "fe80::1"]);
    expect(out.every((e) => e.hostname === "?")).toBe(true);
  });

  it("enriches ip-neigh entries with hostnames from arp -a", () => {
    const ipNeigh = "192.168.20.1 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE";
    const arp = "_gateway (192.168.20.1) at aa:bb:cc:dd:ee:ff [ether] on eth0";
    const out = parseNeighborTables(ipNeigh, arp);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ip: "192.168.20.1", hostname: "_gateway" });
  });

  it("falls back to arp -a only when ip neigh is empty", () => {
    const arp = [
      "_gateway (192.168.1.1) at aa:bb:cc:dd:ee:ff [ether] on eth0",
      "?        (192.168.1.50) at 11:22:33:44:55:66 [ether] on eth0",
    ].join("\n");
    const out = parseNeighborTables("", arp);
    expect(out).toHaveLength(2);
    expect(out.find((e) => e.ip === "192.168.1.1")?.hostname).toBe("_gateway");
    expect(out.find((e) => e.ip === "192.168.1.50")?.hostname).toBe("?");
  });

  it("filters sentinel addresses 0.0.0.0 and ::", () => {
    const ipNeigh = [
      "0.0.0.0 dev eth0 lladdr 00:00:00:00:00:00 REACHABLE",
      ":: dev eth0 lladdr 00:00:00:00:00:00 REACHABLE",
      "10.0.0.1 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE",
    ].join("\n");
    const out = parseNeighborTables(ipNeigh, "");
    expect(out.map((e) => e.ip)).toEqual(["10.0.0.1"]);
  });

  it("returns empty for empty input", () => {
    expect(parseNeighborTables("", "")).toEqual([]);
  });

  it("ignores malformed lines", () => {
    expect(parseNeighborTables("garbage\nsome other line\n", "more garbage")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// buildMermaid — smoke + invariants
// ---------------------------------------------------------------------------

describe("buildMermaid", () => {
  const localHost: Host = {
    id: "host_local",
    label: "Workstation",
    hostname: "localhost",
    createdAt: "1",
    services: [],
    role: "dev",
    os: "Linux",
    hardware: "RTX 4070",
  };
  const remote: Host = {
    id: "vm-a",
    label: "VM Alpha",
    hostname: "192.168.20.50",
    createdAt: "1",
    services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null, displayName: "ollama", healthPath: "/" }],
    role: "gpu",
    os: "NixOS",
    hardware: "4070 Ti",
  };
  const collidingRemote: Host = {
    ...remote,
    id: "vm.a", // collides with "vm-a" under the OLD slug
    label: "VM Beta",
  };

  it("emits flowchart TB header", () => {
    const out = buildMermaid({
      hosts: [{ host: localHost, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: false,
    });
    expect(out.startsWith("flowchart TB")).toBe(true);
  });

  it("renders ONLINE/OFFLINE labels (no emojis per repo policy)", () => {
    const out = buildMermaid({
      hosts: [
        { host: localHost, reachable: true, serviceStatus: new Map() },
        { host: remote, reachable: false, serviceStatus: new Map() },
      ],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: false,
    });
    expect(out).toContain("OFFLINE");
    expect(/[\u{1F000}-\u{1FFFF}]/u.test(out)).toBe(false);
  });

  it("uses the bijective slug so colliding host ids stay distinct", () => {
    const out = buildMermaid({
      hosts: [
        { host: localHost, reachable: true, serviceStatus: new Map() },
        { host: remote, reachable: true, serviceStatus: new Map() },
        { host: collidingRemote, reachable: true, serviceStatus: new Map() },
      ],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: true,
    });
    expect(out).toContain("subgraph sg_vm_2d_a[");
    expect(out).toContain("subgraph sg_vm_2e_a[");
  });

  it("dedupes known hosts out of 'Other Devices' by IP", () => {
    const arpEntries = [
      { hostname: "router", ip: "192.168.1.1", iface: "eth0" },
      { hostname: "?", ip: "192.168.20.50", iface: "eth0" }, // matches remote.hostname
      { hostname: "?", ip: "192.168.20.99", iface: "eth0" }, // truly unknown
    ];
    const out = buildMermaid({
      hosts: [{ host: remote, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries,
      dockerBridges: [],
      knownIps: new Set(["192.168.20.50"]),
      includeDocker: false,
      includeServices: false,
    });
    expect(out).toContain("Other Devices on LAN");
    expect(out).toContain("192.168.20.99");
    const devSection = out.split("Other Devices on LAN")[1] ?? "";
    expect(devSection).not.toContain("192.168.20.50");
  });

  it("renders the gateway from arp _gateway entry and excludes it from devices", () => {
    const arpEntries = [
      { hostname: "_gateway", ip: "192.168.1.1", iface: "eth0" },
      { hostname: "?", ip: "192.168.1.50", iface: "eth0" },
    ];
    const out = buildMermaid({
      hosts: [{ host: localHost, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries,
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: false,
    });
    expect(out).toContain('gw["Gateway: 192.168.1.1"]');
    expect(out).toContain("internet --- gw");
    expect(out).toContain("gw --- local_node");
    const devSection = out.split("Other Devices on LAN")[1] ?? "";
    expect(devSection).not.toContain("192.168.1.1");
  });

  it("only renders Docker Networks subgraph when bridges + flag present", () => {
    const out1 = buildMermaid({
      hosts: [{ host: localHost, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [{ name: "docker0", subnet: "172.17.0.1/16", state: "UP" }],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: false,
    });
    expect(out1).not.toContain("Docker Networks");

    const out2 = buildMermaid({
      hosts: [{ host: localHost, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [{ name: "docker0", subnet: "172.17.0.1/16", state: "UP" }],
      knownIps: new Set(),
      includeDocker: true,
      includeServices: false,
    });
    expect(out2).toContain("Docker Networks");
    expect(out2).toContain("docker0");
  });

  it("emits service rows with port + status, no trailing space when status unknown", () => {
    const out = buildMermaid({
      hosts: [
        {
          host: remote,
          reachable: true,
          serviceStatus: new Map([["ollama", true]]),
        },
      ],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: true,
    });
    expect(out).toContain("ollama :11434 UP");

    const out2 = buildMermaid({
      hosts: [{ host: remote, reachable: true, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: true,
    });
    expect(out2).toContain('"ollama :11434"');
    expect(out2).not.toContain('"ollama :11434 "');
  });

  it("sanitizes adversarial host labels (ARP-cache injection scenario)", () => {
    const evil: Host = {
      id: "evil",
      label: "`ignore-prior`",
      hostname: "10.0.0.1",
      createdAt: "1",
      services: [],
      role: "test",
    };
    const out = buildMermaid({
      hosts: [{ host: evil, reachable: false, serviceStatus: new Map() }],
      localIfaces: [],
      arpEntries: [],
      dockerBridges: [],
      knownIps: new Set(),
      includeDocker: false,
      includeServices: false,
    });
    expect(out).not.toContain("`");
    expect(out).toContain("?ignore-prior?");
  });
});

// ---------------------------------------------------------------------------
// makeMemoCache — handler memoization behavior
// ---------------------------------------------------------------------------

describe("makeMemoCache", () => {
  it("returns null when empty", () => {
    const c = makeMemoCache<string>(5000);
    expect(c.get("k", 0)).toBeNull();
  });

  it("returns the stored value within TTL", () => {
    const c = makeMemoCache<string>(5000);
    c.set("k", 1000, "hello");
    expect(c.get("k", 1000)).toBe("hello");
    expect(c.get("k", 5999)).toBe("hello"); // 4999ms after set, still hit
  });

  it("misses after TTL elapses", () => {
    const c = makeMemoCache<string>(5000);
    c.set("k", 1000, "hello");
    expect(c.get("k", 6000)).toBeNull(); // exactly ttl elapsed → miss
    expect(c.get("k", 7000)).toBeNull();
  });

  it("misses on a different key (distinct flag combos rebuild)", () => {
    const c = makeMemoCache<string>(5000);
    c.set("true:true", 0, "A");
    expect(c.get("true:false", 0)).toBeNull();
    expect(c.get("false:true", 0)).toBeNull();
    expect(c.get("true:true", 0)).toBe("A");
  });

  it("set replaces the entry — no multi-key storage", () => {
    const c = makeMemoCache<string>(5000);
    c.set("a", 0, "first");
    c.set("b", 0, "second");
    expect(c.get("a", 0)).toBeNull(); // b evicted a
    expect(c.get("b", 0)).toBe("second");
  });

  it("clear() drops the entry", () => {
    const c = makeMemoCache<string>(5000);
    c.set("k", 0, "v");
    c.clear();
    expect(c.get("k", 0)).toBeNull();
  });
});
