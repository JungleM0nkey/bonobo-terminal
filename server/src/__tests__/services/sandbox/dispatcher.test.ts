/**
 * Tests for executeWithFallback — the dispatch layer that routes a sandbox
 * exec to the picked backend and transparently falls back to bwrap if
 * smolvm's setup fails. Backends are injected (no real bwrap or smolvm).
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { executeWithFallback } from "../../../services/sandbox/dispatcher.js";
import { SandboxSetupError, type SandboxBackend, type SandboxExecOpts, type SandboxExecResult } from "../../../services/sandbox/sandboxBackend.js";
import type { SandboxBackendName } from "../../../services/sandbox/probe.js";
import { resetSandboxProbeCache } from "../../../services/sandbox/probe.js";

const STUB_OPTS: SandboxExecOpts = {
  language: "python",
  scriptPath: "/tmp/script.py",
  scratchDir: "/tmp/scratch",
  inputs: [],
  cwd: "/tmp",
  memoryLimitMb: 128,
  timeoutMs: 10_000,
};

class StubBackend implements SandboxBackend {
  calls = 0;
  constructor(
    readonly name: SandboxBackendName,
    private readonly behavior: () => SandboxExecResult | Promise<SandboxExecResult>,
  ) {}
  async execute(_opts: SandboxExecOpts): Promise<SandboxExecResult> {
    this.calls++;
    return this.behavior();
  }
}

function ok(stdout: string): SandboxExecResult {
  return { stdout, stderr: "", exitCode: 0, timedOut: false };
}

describe("executeWithFallback", () => {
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

  it("auto + smolvm OK → uses smolvm, no fallback", async () => {
    process.env.SANDBOX_BACKEND = "smolvm"; // force probe to "smolvm"
    const sm = new StubBackend("smolvm", () => ok("from-sm"));
    const bw = new StubBackend("bwrap", () => ok("from-bw"));
    const out = await executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw });
    expect(out.backendUsed).toBe("smolvm");
    expect(out.result.stdout).toBe("from-sm");
    expect(out.fallbackReason).toBeUndefined();
    expect(sm.calls).toBe(1);
    expect(bw.calls).toBe(0);
  });

  it("smolvm throws SandboxSetupError → transparent fallback to bwrap", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const sm = new StubBackend("smolvm", () => {
      throw new SandboxSetupError("smolvm wrapper error: Error: agent rootfs missing");
    });
    const bw = new StubBackend("bwrap", () => ok("from-bw-fallback"));
    const out = await executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw });
    expect(out.backendUsed).toBe("bwrap");
    expect(out.result.stdout).toBe("from-bw-fallback");
    expect(out.fallbackReason).toContain("agent rootfs missing");
    expect(sm.calls).toBe(1);
    expect(bw.calls).toBe(1);
  });

  it("smolvm user-script failure (non-zero exit) does NOT trigger fallback", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const sm = new StubBackend("smolvm", () => ({
      stdout: "", stderr: "Traceback: NameError", exitCode: 1, timedOut: false,
    }));
    const bw = new StubBackend("bwrap", () => ok("should-not-run"));
    const out = await executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw });
    expect(out.backendUsed).toBe("smolvm");
    expect(out.result.exitCode).toBe(1);
    expect(out.fallbackReason).toBeUndefined();
    expect(bw.calls).toBe(0);
  });

  it("smolvm timeout does NOT trigger fallback (timedOut is a normal result)", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const sm = new StubBackend("smolvm", () => ({
      stdout: "", stderr: "container timed out after 5000ms", exitCode: 124, timedOut: true,
    }));
    const bw = new StubBackend("bwrap", () => ok("nope"));
    const out = await executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw });
    expect(out.backendUsed).toBe("smolvm");
    expect(out.result.timedOut).toBe(true);
    expect(bw.calls).toBe(0);
  });

  it("env=bwrap → uses bwrap; SandboxSetupError from bwrap propagates (no smolvm fallback)", async () => {
    process.env.SANDBOX_BACKEND = "bwrap";
    const sm = new StubBackend("smolvm", () => ok("nope-smolvm"));
    const bw = new StubBackend("bwrap", () => {
      throw new SandboxSetupError("bwrap setup failed");
    });
    await expect(executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw }))
      .rejects.toThrow("bwrap setup failed");
    expect(sm.calls).toBe(0);
  });

  it("smolvm throws non-setup error → propagates (no fallback)", async () => {
    process.env.SANDBOX_BACKEND = "smolvm";
    const sm = new StubBackend("smolvm", () => {
      throw new Error("some other unexpected error");
    });
    const bw = new StubBackend("bwrap", () => ok("nope"));
    await expect(executeWithFallback(STUB_OPTS, { smolvm: sm, bwrap: bw }))
      .rejects.toThrow("some other unexpected error");
    expect(bw.calls).toBe(0);
  });
});
