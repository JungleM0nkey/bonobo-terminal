/**
 * Tests for the probe + cached-state surface introduced in Phase 3 of the
 * sandboxPolicy refactor.
 *
 * These exercise `_resetForTest()`, `probeAll()`, `getProbeState()`, and the
 * compat-wrapped `probeBwrap()` / `isSandboxAvailable()`. Most assertions are
 * shape-only (probe results depend on host) — the value of resetting state is
 * that we can ASSERT the post-reset null contract holds.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  _resetForTest,
  probeAll,
  probeBwrap,
  isSandboxAvailable,
  getProbeState,
  resolveInterpreters,
} from "../../config/sandboxPolicy.js";

describe("_resetForTest", () => {
  it("resets probe state to null", async () => {
    // Prime the cache.
    await probeAll();
    const primed = getProbeState();
    expect(primed.bwrap !== null || primed.systemdRun !== null).toBe(true);

    _resetForTest();
    const reset = getProbeState();
    expect(reset.bwrap).toBeNull();
    expect(reset.systemdRun).toBeNull();
    expect(reset.systemdRunUserMode).toBeNull();
  });

  it("resets interpreter cache too — subsequent resolveInterpreters() spawns again", () => {
    // Prime.
    const before = resolveInterpreters();
    expect(before).toBeTruthy();

    _resetForTest();
    // After reset the cache is null; a fresh call must rebuild it.
    const after = resolveInterpreters();
    expect(after).toBeTruthy();
    // The result shape is the same (host doesn't change between calls), but
    // the object identity differs after a reset.
    expect(after).not.toBe(before);
  });
});

describe("probeAll", () => {
  beforeEach(() => {
    _resetForTest();
  });

  it("returns a concrete ProbeResult with three boolean fields", async () => {
    const result = await probeAll();
    expect(typeof result.bwrap).toBe("boolean");
    expect(typeof result.systemdRun).toBe("boolean");
    expect(typeof result.systemdRunUserMode).toBe("boolean");
  });

  it("populates getProbeState() to concrete booleans after running", async () => {
    expect(getProbeState().bwrap).toBeNull();
    await probeAll();
    const state = getProbeState();
    expect(state.bwrap).not.toBeNull();
    expect(state.systemdRun).not.toBeNull();
    expect(state.systemdRunUserMode).not.toBeNull();
  });

  it("is idempotent — second call returns same values without re-probing", async () => {
    const first = await probeAll();
    const second = await probeAll();
    expect(second).toEqual(first);
  });

  it("when systemd-run is unavailable, systemdRunUserMode is false (not null)", async () => {
    const result = await probeAll();
    if (!result.systemdRun) {
      expect(result.systemdRunUserMode).toBe(false);
    }
  });
});

describe("probeBwrap (compat wrapper)", () => {
  beforeEach(() => {
    _resetForTest();
  });

  it("returns just the bwrap boolean of ProbeResult", async () => {
    const full = await probeAll();
    _resetForTest();
    const single = await probeBwrap();
    expect(single).toBe(full.bwrap);
  });
});

describe("isSandboxAvailable", () => {
  beforeEach(() => {
    _resetForTest();
  });

  it("returns false before any probe has run", () => {
    expect(isSandboxAvailable()).toBe(false);
  });

  it("mirrors the cached bwrap probe result after probeAll", async () => {
    const { bwrap } = await probeAll();
    expect(isSandboxAvailable()).toBe(bwrap);
  });
});
