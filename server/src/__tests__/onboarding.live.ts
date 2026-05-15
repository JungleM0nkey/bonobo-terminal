/**
 * Live integration test — probe-all against melmbox (192.168.30.50).
 *
 * **Why .live.ts and NOT .test.ts:**
 * Bun's test runner auto-discovers *.test.ts / *.spec.ts. The `.live.`
 * infix is intentionally chosen to evade that discovery so this file runs
 * ONLY via `bun run test:live` (or an explicit path argument). Naming it
 * *.test.ts would force it into every `bun test` run, which would fail in
 * environments without LAN access to melmbox.
 *
 * **Failure mode:** if melmbox is unreachable the `beforeAll` throws loudly
 * with a clear message. That is the correct behaviour per CLAUDE.md: "must
 * throw loudly in beforeAll if env/services unreachable."
 *
 * Exercises the same `probeHost` pipeline used by `POST /api/hosts/probe-all`.
 */
import { describe, it, expect, beforeAll } from "bun:test";
import { probeHost } from "../services/hosts/hostProbeService.js";
import { registerProvider, getProvider } from "../services/providers/registry.js";
import { ollamaProvider } from "../services/providers/ollama/provider.js";
import { qdrantProvider } from "../services/providers/qdrant/provider.js";
import type { Host } from "../services/hosts/types.js";

const MELMBOX = "192.168.30.50";
const OLLAMA_PORT = 11434;
const QDRANT_PORT = 6333;
const PING_TIMEOUT_MS = 1500;

async function pingPort(host: string, port: number): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PING_TIMEOUT_MS);
  try {
    const res = await fetch(`http://${host}:${port}/`, { signal: ctrl.signal });
    // Any HTTP response (including 404) means the port is up.
    return res.status >= 200 && res.status < 600;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Ensure providers are registered. Guard against duplicate registration from
// other test files that may share the module-level registry singleton.
if (!getProvider("ollama")) {
  registerProvider(ollamaProvider);
}
if (!getProvider("qdrant")) {
  registerProvider(qdrantProvider);
}

describe("onboarding.live — probe-all against melmbox", () => {
  beforeAll(async () => {
    const [ollamaUp, qdrantUp] = await Promise.all([
      pingPort(MELMBOX, OLLAMA_PORT),
      pingPort(MELMBOX, QDRANT_PORT),
    ]);
    if (!ollamaUp || !qdrantUp) {
      throw new Error(
        `live test prerequisites unmet: ` +
          `ollama=${ollamaUp} (${MELMBOX}:${OLLAMA_PORT}), ` +
          `qdrant=${qdrantUp} (${MELMBOX}:${QDRANT_PORT}). ` +
          `Ensure melmbox is reachable before running test:live.`,
      );
    }
  });

  it("probeHost reports ollama as ok on melmbox", async () => {
    const host: Host = {
      id: "live-melmbox",
      label: "melmbox",
      hostname: MELMBOX,
      createdAt: new Date().toISOString(),
      bootstrappedFromEnv: false,
      services: [
        { providerId: "ollama", port: OLLAMA_PORT, enabled: true, auth: null },
      ],
    };
    const results = await probeHost(host, new AbortController().signal);
    const ollama = results.find((r) => r.providerId === "ollama");
    expect(ollama).toBeDefined();
    expect(ollama?.result?.ok).toBe(true);
  }, 10_000);

  it("probeHost reports qdrant as ok on melmbox", async () => {
    const host: Host = {
      id: "live-melmbox",
      label: "melmbox",
      hostname: MELMBOX,
      createdAt: new Date().toISOString(),
      bootstrappedFromEnv: false,
      services: [
        { providerId: "qdrant", port: QDRANT_PORT, enabled: true, auth: null },
      ],
    };
    const results = await probeHost(host, new AbortController().signal);
    const qdrant = results.find((r) => r.providerId === "qdrant");
    expect(qdrant).toBeDefined();
    expect(qdrant?.result?.ok).toBe(true);
  }, 10_000);

  it("probe-all: both ollama and qdrant are ok in a single fan-out call", async () => {
    const host: Host = {
      id: "live-melmbox",
      label: "melmbox",
      hostname: MELMBOX,
      createdAt: new Date().toISOString(),
      bootstrappedFromEnv: false,
      services: [
        { providerId: "ollama", port: OLLAMA_PORT, enabled: true, auth: null },
        { providerId: "qdrant", port: QDRANT_PORT, enabled: true, auth: null },
      ],
    };
    const results = await probeHost(host, new AbortController().signal);

    const okIds = results.filter((r) => r.result?.ok === true).map((r) => r.providerId);
    expect(okIds).toContain("ollama");
    expect(okIds).toContain("qdrant");
  }, 10_000);
});
