import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCapabilities, _resetCapabilitiesForTesting } from "../../bootstrap/initCapabilities.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("init-test");

describe("initCapabilities", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "init-"));
    _resetCapabilitiesForTesting();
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

  it("throws when capability coverage fails", async () => {
    process.env.CAPABILITIES_BOOT_GATE = "1";
    process.env.CAPABILITIES_DATA_DIR = dir;
    // Override: tell init to skip the providers import so no provider registers.
    process.env.CAPABILITIES_SKIP_PROVIDERS = "1";
    await expect(initCapabilities(log)).rejects.toThrow(/coverage drift/i);
    delete process.env.CAPABILITIES_SKIP_PROVIDERS;
  });
});
