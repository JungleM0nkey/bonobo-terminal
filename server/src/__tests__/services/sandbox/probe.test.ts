/**
 * Unit tests for the sandbox probe / pickBackend selector.
 *
 * The real probes shell out to smolvm / bwrap, which we don't exercise here —
 * tests pass injected probe fns via the `probes` arg so the selector's
 * override precedence and probe-failure fallback logic can be asserted
 * deterministically.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { pickBackend, resetSandboxProbeCache, type SandboxProbeFns } from "../../../services/sandbox/probe.js";

function fakeProbes(smolvm: boolean, bwrap: boolean): SandboxProbeFns {
  return {
    smolvm: () => Promise.resolve(smolvm),
    bwrap: () => Promise.resolve(bwrap),
  };
}

describe("pickBackend", () => {
  let prevEnv: string | undefined;

  beforeEach(() => {
    prevEnv = process.env.SANDBOX_BACKEND;
    delete process.env.SANDBOX_BACKEND;
    resetSandboxProbeCache();
  });

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.SANDBOX_BACKEND;
    else process.env.SANDBOX_BACKEND = prevEnv;
    resetSandboxProbeCache();
  });

  // --- auto mode ----------------------------------------------------------

  it("auto + both ok → prefers smolvm", async () => {
    const result = await pickBackend(undefined, fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  it("auto + smolvm failed → falls back to bwrap", async () => {
    const result = await pickBackend(undefined, fakeProbes(false, true));
    expect(result).toBe("bwrap");
  });

  it("auto + both failed → returns null", async () => {
    const result = await pickBackend(undefined, fakeProbes(false, false));
    expect(result).toBeNull();
  });

  // --- env override -------------------------------------------------------

  it("env=smolvm + probe ok → smolvm", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const result = await pickBackend(undefined, fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  it("env=smolvm + smolvm probe failed → null (no silent fallback)", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const result = await pickBackend(undefined, fakeProbes(false, true));
    expect(result).toBeNull();
  });

  it("env=bwrap + probe ok → bwrap (even when smolvm is available)", async () => {
    process.env.SANDBOX_BACKEND = "bwrap";
    const result = await pickBackend(undefined, fakeProbes(true, true));
    expect(result).toBe("bwrap");
  });

  it("env=bwrap + bwrap probe failed → null", async () => {
    process.env.SANDBOX_BACKEND = "bwrap";
    const result = await pickBackend(undefined, fakeProbes(true, false));
    expect(result).toBeNull();
  });

  it("env is case-insensitive", async () => {
    process.env.SANDBOX_BACKEND = "SMOLVM";
    const result = await pickBackend(undefined, fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  it("env=<garbage> is treated as auto", async () => {
    process.env.SANDBOX_BACKEND = "wut";
    const result = await pickBackend(undefined, fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  // --- limits.json override ----------------------------------------------

  it("limits override=smolvm (no env) → smolvm", async () => {
    const result = await pickBackend("smolvm", fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  it("limits override=bwrap (no env) → bwrap even if smolvm is up", async () => {
    const result = await pickBackend("bwrap", fakeProbes(true, true));
    expect(result).toBe("bwrap");
  });

  it("env beats limits.json", async () => {
    process.env.SANDBOX_BACKEND = "bwrap";
    const result = await pickBackend("smolvm", fakeProbes(true, true));
    expect(result).toBe("bwrap");
  });

  it("limits=auto falls back to probe", async () => {
    const result = await pickBackend("auto", fakeProbes(true, true));
    expect(result).toBe("smolvm");
  });

  // --- caching ------------------------------------------------------------

  it("caches the decision after first call", async () => {
    let smolvmCalls = 0;
    const probes: SandboxProbeFns = {
      smolvm: async () => { smolvmCalls++; return true; },
      bwrap: async () => true,
    };
    await pickBackend(undefined, probes);
    await pickBackend(undefined, probes);
    await pickBackend(undefined, probes);
    expect(smolvmCalls).toBe(1);
  });

  it("resetSandboxProbeCache() clears the cache", async () => {
    let smolvmCalls = 0;
    const probes: SandboxProbeFns = {
      smolvm: async () => { smolvmCalls++; return true; },
      bwrap: async () => true,
    };
    await pickBackend(undefined, probes);
    resetSandboxProbeCache();
    await pickBackend(undefined, probes);
    expect(smolvmCalls).toBe(2);
  });
});
