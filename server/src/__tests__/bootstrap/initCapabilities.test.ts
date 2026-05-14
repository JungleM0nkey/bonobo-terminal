import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCapabilities, _resetCapabilitiesForTesting, _resetProvidersForTesting } from "../../bootstrap/initCapabilities.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("init-test");

describe("initCapabilities", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "init-"));
    _resetCapabilitiesForTesting();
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
