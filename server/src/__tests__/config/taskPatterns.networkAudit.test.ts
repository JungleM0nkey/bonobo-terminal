/**
 * network-audit task pattern wiring.
 *  - Pattern's keyword regex matches network-audit / topology-map queries.
 *  - Does NOT match irrelevant uses of "audit" (code audit, security audit).
 *  - Pattern body steers toward exec_script and warns against 20+ exec_command probes.
 */
import { describe, it, expect } from "bun:test";
import { getMatchedPatterns, invalidatePatternCache } from "../../config/taskPatterns.js";

describe("network-audit task pattern", () => {
  it("matches network-audit / topology-map user messages", async () => {
    invalidatePatternCache();
    const cases = [
      "audit and create a network map showing the topology",
      "create a network map",
      "show me the network topology",
      "discover all hosts on my LAN",
      "scan my home subnet",
      "ping sweep the /24",
      "do a host discovery on 192.168.1.0/24",
      "enumerate services on the network",
    ];
    for (const msg of cases) {
      const m = await getMatchedPatterns(msg, []);
      expect(m.ids).toContain("network-audit");
    }
  });

  it("does NOT match irrelevant uses of 'audit' / 'scan' / 'map'", async () => {
    const cases = [
      "audit my codebase for security issues",
      "scan my docs for typos",
      "create a sitemap for my website",
      "the network was slow today",
      "map this function to a higher-order one",
    ];
    for (const msg of cases) {
      const m = await getMatchedPatterns(msg, []);
      expect(m.ids).not.toContain("network-audit");
    }
  });

  it("body steers toward exec_script + warns against exec_command spam", async () => {
    const m = await getMatchedPatterns("create a network map of my subnet", []);
    const body = m.prompts.find((p) => p.includes("Network Audit"));
    expect(body).toBeTruthy();
    expect(body!).toContain("exec_script");
    expect(body!).toContain("exec_command");
    expect(body!).toMatch(/ip\s+route|ip\s+neigh/);
  });

  it("emits Mermaid syntax rules so the model doesn't crash the parser with empty labels", async () => {
    invalidatePatternCache();
    const m = await getMatchedPatterns("create a network map of my lan", []);
    const body = m.prompts.find((p) => p.includes("Network Audit"));
    expect(body).toBeTruthy();
    // Must explicitly forbid the empty-label pattern that crashed v11.x.
    expect(body!).toMatch(/id\["{2}\]|empty.{0,15}label/i);
    expect(body!).toMatch(/subgraph/i);
  });

  it("Phase 0 instructs the model to ask for scope when ambiguous", async () => {
    invalidatePatternCache();
    const m = await getMatchedPatterns("create a network map", []);
    const body = m.prompts.find((p) => p.includes("Network Audit"));
    expect(body).toBeTruthy();
    // Must explicitly tell the model to wait before running anything.
    expect(body!).toMatch(/Phase 0/i);
    expect(body!).toMatch(/(ASK|wait).*(reply|scope)/i);
    // Must enumerate the three concrete options (local / LAN / specific subnet).
    expect(body!).toMatch(/local system/i);
    expect(body!).toMatch(/local LAN|parallel \/24/i);
    expect(body!).toMatch(/specific subnet|CIDR/i);
  });
});
