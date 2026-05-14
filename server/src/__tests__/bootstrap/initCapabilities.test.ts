import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCapabilities, _resetCapabilitiesForTesting, _resetProvidersForTesting } from "../../bootstrap/initCapabilities.js";
import { createLogger } from "../../utils/logger.js";
// Direct imports of the built-in providers so we can re-register them
// after `_resetProvidersForTesting()` in beforeEach. We must NOT eagerly
// import `services/providers/index.js` here — its side-effect would
// collide with route tests (routes/capabilities.test.ts,
// routes/hosts.test.ts) that already register `ollamaProvider` at
// module load. Instead we rely on `registerProvider` being idempotent
// for these two built-ins (see services/providers/ollama/index.ts and
// services/providers/openai-compat/index.ts).
import { ollamaProvider } from "../../services/providers/ollama/provider.js";
import { openaiCompatProvider } from "../../services/providers/openai-compat/provider.js";
import { registerProvider } from "../../services/providers/registry.js";

const log = createLogger("init-test");

describe("initCapabilities", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "init-"));
    _resetCapabilitiesForTesting();
    // Reset provider registry to a clean baseline, then re-register
    // the two built-ins. Other test files (routes/capabilities.test.ts,
    // routes/hosts.test.ts) leave the registry populated from their own
    // direct registerProvider calls; resetting here guarantees we start
    // with exactly { ollama, openai-compat } regardless of run order.
    // initCapabilities' internal `await import("./providers/index.js")`
    // is idempotent (see services/providers/{ollama,openai-compat}/index.ts).
    _resetProvidersForTesting();
    registerProvider(ollamaProvider);
    registerProvider(openaiCompatProvider);
    // Clean any env vars that could trigger env-var bootstrap.
    for (const k of [
      "VISION_OLLAMA_URL", "VISION_MODEL",
      "RESEARCH_AGENT_URL", "RESEARCH_AGENT_MODEL",
      "RESEARCH_AGENT_MELMBOX_URL", "RESEARCH_AGENT_MELMBOX_MODEL",
      "LOCAL_OLLAMA_URL", "LOCAL_SUMMARIZER_MODEL", "SUMMARIZER_MODEL",
    ]) {
      delete process.env[k];
    }
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.CAPABILITIES_BOOT_GATE;
    delete process.env.CAPABILITIES_DATA_DIR;
  });

  it("is a no-op when CAPABILITIES_BOOT_GATE is not 1", async () => {
    process.env.CAPABILITIES_DATA_DIR = dir;
    await initCapabilities(log);
    expect(existsSync(join(dir, "hosts.json"))).toBe(false);
  });

  it("runs full init when CAPABILITIES_BOOT_GATE=1", async () => {
    process.env.CAPABILITIES_BOOT_GATE = "1";
    process.env.CAPABILITIES_DATA_DIR = dir;
    await initCapabilities(log);
    expect(existsSync(join(dir, "hosts.json"))).toBe(true);
    // host_local seeded
    const txt = await Bun.file(join(dir, "hosts.json")).text();
    expect(txt).toContain("host_local");
    expect(txt).toContain("127.0.0.1");
  });

  it("auto-enables when env vars synthesize a host", async () => {
    process.env.CAPABILITIES_DATA_DIR = dir;
    // No CAPABILITIES_BOOT_GATE set.
    process.env.VISION_OLLAMA_URL = "http://localhost:11434";
    process.env.VISION_MODEL = "gemma3:4b";
    try {
      await initCapabilities(log);
      expect(existsSync(join(dir, "hosts.json"))).toBe(true);
      const txt = await Bun.file(join(dir, "hosts.json")).text();
      expect(txt).toContain("localhost");
      expect(txt).toContain("bootstrappedFromEnv");
    } finally {
      delete process.env.VISION_OLLAMA_URL;
      delete process.env.VISION_MODEL;
    }
  });

  it("stays disabled when neither gate nor env vars are set", async () => {
    process.env.CAPABILITIES_DATA_DIR = dir;
    await initCapabilities(log);
    expect(existsSync(join(dir, "hosts.json"))).toBe(false);
  });

  it("throws when capability coverage fails", async () => {
    process.env.CAPABILITIES_BOOT_GATE = "1";
    process.env.CAPABILITIES_DATA_DIR = dir;
    // Clear any providers registered by earlier tests' side-effect imports,
    // then tell init to skip the providers import so no provider registers.
    _resetProvidersForTesting();
    process.env.CAPABILITIES_SKIP_PROVIDERS = "1";
    await expect(initCapabilities(log)).rejects.toThrow(/coverage drift/i);
    delete process.env.CAPABILITIES_SKIP_PROVIDERS;
  });
});
