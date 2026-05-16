import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import {
  buildSpawnArgv,
  maybeWarnNoCgroup,
  startRunner,
  stopRunner,
  SandboxUnavailableError,
  _resetSpawnerWarnLatchForTest,
} from "../../../services/projectRunner/runnerSpawner.js";
import type { RunConfig } from "../../../services/projectRunner/runnerStore.js";
import { DEV_SERVER_DEFAULTS } from "../../../config/sandboxPolicy.js";
import { state as sandboxState } from "../../../config/sandbox/state.js";

// ---------------------------------------------------------------------------
// Pure buildSpawnArgv() unit tests — no real processes spawned.
// ---------------------------------------------------------------------------

describe("buildSpawnArgv (pure)", () => {
  const baseOpts = { cwd: "/tmp/test-cwd", command: "bun -e 'Bun.serve({port:3000})'" };

  test("systemd-run available → argv starts with cgroup-scoped systemd-run prefix", () => {
    // Force the probe cache: systemd-run usable in user mode.
    const prev = { a: sandboxState.systemdRunAvailable, u: sandboxState.systemdRunUserMode };
    sandboxState.systemdRunAvailable = true;
    sandboxState.systemdRunUserMode = true;
    try {
      const argv = buildSpawnArgv({ ...baseOpts, withSystemdRun: true });
      expect(argv.slice(0, 4)).toEqual(["systemd-run", "--user", "--scope", "--quiet"]);
      // setsid must come AFTER the systemd-run prefix block.
      const setsidIdx = argv.indexOf("setsid");
      expect(setsidIdx).toBeGreaterThan(3);
      // The bwrap invocation lives inside the bash -c payload (one argv slot).
      expect(argv[setsidIdx + 1]).toBe("bash");
      expect(argv[setsidIdx + 2]).toBe("-c");
      expect(argv[setsidIdx + 3]).toContain("exec bwrap ");
    } finally {
      sandboxState.systemdRunAvailable = prev.a;
      sandboxState.systemdRunUserMode = prev.u;
    }
  });

  test("argv carries the documented dev-server cgroup caps (4G / 400% / 2048)", () => {
    const prev = { a: sandboxState.systemdRunAvailable, u: sandboxState.systemdRunUserMode };
    sandboxState.systemdRunAvailable = true;
    sandboxState.systemdRunUserMode = true;
    try {
      const argv = buildSpawnArgv({ ...baseOpts, withSystemdRun: true });
      // systemd-run emits "-p key=value" pairs — concat pairs for a single needle scan.
      const flat = argv.join(" ");
      expect(flat).toContain(`-p MemoryHigh=${DEV_SERVER_DEFAULTS.memoryHighMb}M`);
      expect(flat).toContain(`-p CPUQuota=${DEV_SERVER_DEFAULTS.cpuQuotaPct}%`);
      expect(flat).toContain(`-p TasksMax=${DEV_SERVER_DEFAULTS.tasksMax}`);
      // Spec values must equal 4096 / 400 / 2048 — guard against drift.
      expect(DEV_SERVER_DEFAULTS.memoryHighMb).toBe(4096);
      expect(DEV_SERVER_DEFAULTS.cpuQuotaPct).toBe(400);
      expect(DEV_SERVER_DEFAULTS.tasksMax).toBe(2048);
    } finally {
      sandboxState.systemdRunAvailable = prev.a;
      sandboxState.systemdRunUserMode = prev.u;
    }
  });

  test("withSystemdRun=false → bare setsid bash bwrap, no systemd-run prefix", () => {
    const argv = buildSpawnArgv({ ...baseOpts, withSystemdRun: false });
    expect(argv[0]).toBe("setsid");
    expect(argv[1]).toBe("bash");
    expect(argv[2]).toBe("-c");
    expect(argv.indexOf("systemd-run")).toBe(-1);
    // The bash -c payload still launches bwrap and the user's command.
    expect(argv[3]).toContain("exec bwrap ");
    expect(argv[3]).toContain("Bun.serve({port:3000})");
  });

  test("withSystemdRun=true but probe says user-mode unavailable → falls through to bare setsid", () => {
    const prev = { a: sandboxState.systemdRunAvailable, u: sandboxState.systemdRunUserMode };
    sandboxState.systemdRunAvailable = false;
    sandboxState.systemdRunUserMode = false;
    try {
      // Even when the caller passes withSystemdRun=true, the internal
      // buildSystemdRunPrefixExec() returns [] and we fall back to a bare
      // setsid argv — same shape as withSystemdRun=false.
      const argv = buildSpawnArgv({ ...baseOpts, withSystemdRun: true });
      expect(argv[0]).toBe("setsid");
      expect(argv.indexOf("systemd-run")).toBe(-1);
    } finally {
      sandboxState.systemdRunAvailable = prev.a;
      sandboxState.systemdRunUserMode = prev.u;
    }
  });

  test("PGID sentinel is the first emission of the bash -c payload", () => {
    const argv = buildSpawnArgv({ ...baseOpts, withSystemdRun: false });
    // The bash -c body is argv[3] in the bare path.
    expect(argv[3]?.startsWith(`echo "__BONOBO_DEVSERVER_PGID__=$$"`)).toBe(true);
  });

  test("custom limits override DEV_SERVER_DEFAULTS in emitted -p flags", () => {
    const prev = { a: sandboxState.systemdRunAvailable, u: sandboxState.systemdRunUserMode };
    sandboxState.systemdRunAvailable = true;
    sandboxState.systemdRunUserMode = true;
    try {
      const argv = buildSpawnArgv({
        ...baseOpts,
        withSystemdRun: true,
        limits: { memoryHighMb: 256, cpuQuotaPct: 100, tasksMax: 64 },
      });
      const flat = argv.join(" ");
      expect(flat).toContain("-p MemoryHigh=256M");
      expect(flat).toContain("-p CPUQuota=100%");
      expect(flat).toContain("-p TasksMax=64");
      expect(flat).not.toContain("MemoryHigh=4096M");
    } finally {
      sandboxState.systemdRunAvailable = prev.a;
      sandboxState.systemdRunUserMode = prev.u;
    }
  });
});

describe("maybeWarnNoCgroup (one-shot warn latch)", () => {
  let calls: string[];
  let origWarn: typeof console.warn;
  beforeEach(() => {
    _resetSpawnerWarnLatchForTest();
    calls = [];
    origWarn = console.warn;
    console.warn = (...args: unknown[]) => { calls.push(args.map(String).join(" ")); };
  });
  afterEach(() => {
    console.warn = origWarn;
    _resetSpawnerWarnLatchForTest();
  });

  test("emits a single warning the first time and is idempotent thereafter", () => {
    const first = maybeWarnNoCgroup();
    const second = maybeWarnNoCgroup();
    const third = maybeWarnNoCgroup();
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(third).toBe(false);
    expect(calls.length).toBe(1);
    // The warning must mention the cgroup caps so operators can spot it.
    expect(calls[0]).toContain("MemoryHigh=4G");
    expect(calls[0]).toContain("CPUQuota=400%");
    expect(calls[0]).toContain("TasksMax=2048");
    expect(calls[0]).toContain("systemd-run");
  });
});

describe("startRunner — bwrap availability gate", () => {
  test("injected probe returning false → throws SandboxUnavailableError, no port allocated", async () => {
    const registry = createRunnerRegistry({ maxConcurrent: 1 });
    const cfg: RunConfig = {
      id: "c-na", projectId: "p1", name: "no-bwrap",
      command: "bun -e 'Bun.serve({port:Number(process.env.PORT)})'",
      env: {}, createdAt: 0, updatedAt: 0,
    };

    let thrown: unknown;
    try {
      await startRunner(cfg, { id: "p1", cwd: "/tmp" } as any, {
        registry,
        bwrapProbe: async () => false,
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(SandboxUnavailableError);
    expect((thrown as SandboxUnavailableError).code).toBe("SANDBOX_UNAVAILABLE");
    expect((thrown as Error).message).toContain("bwrap not found on PATH");
    expect((thrown as Error).message).toContain("bubblewrap");
    // No runner should have been registered.
    expect(registry.listAll().length).toBe(0);
  });

  test("cached probe state bwrap=false → throws SandboxUnavailableError without invoking spawn", async () => {
    const prev = sandboxState.bwrapProbeResult;
    sandboxState.bwrapProbeResult = false;
    try {
      const registry = createRunnerRegistry({ maxConcurrent: 1 });
      const cfg: RunConfig = {
        id: "c-cached", projectId: "p1", name: "no-bwrap",
        command: "echo hi",
        env: {}, createdAt: 0, updatedAt: 0,
      };
      let thrown: unknown;
      try {
        await startRunner(cfg, { id: "p1", cwd: "/tmp" } as any, { registry });
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(SandboxUnavailableError);
      expect(registry.listAll().length).toBe(0);
    } finally {
      sandboxState.bwrapProbeResult = prev;
    }
  });
});

// ---------------------------------------------------------------------------
// Integration tests — actually spawn bwrap (skipped if bwrap missing).
// ---------------------------------------------------------------------------

const HAS_BWRAP = await Bun.$`which bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
const maybe = HAS_BWRAP ? describe : describe.skip;

maybe("runnerSpawner (integration, requires bwrap)", () => {
  let dir: string;
  let registry: ReturnType<typeof createRunnerRegistry>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "spawner-"));
    registry = createRunnerRegistry({ maxConcurrent: 4 });
  });
  afterEach(async () => {
    await registry.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });

  test("startRunner spawns a Bun.serve and reaches running within 10s", async () => {
    const cfg: RunConfig = {
      id: "c1", projectId: "p1", name: "test", framework: "bun",
      command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "running", 10_000);
    expect(registry.get(handle.rid)!.status).toBe("running");
    expect(handle.port).toBeGreaterThan(0);
    const res = await fetch(`http://127.0.0.1:${handle.port}/`);
    expect(await res.text()).toBe("ok");
  });

  test("stopRunner SIGTERMs the process group; status flips to exited", async () => {
    const cfg: RunConfig = {
      id: "c2", projectId: "p1", name: "test",
      command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "running", 10_000);
    await stopRunner(handle.rid, { registry });
    expect(["exited", "crashed"]).toContain(registry.get(handle.rid)!.status);
  });

  test("crash <10s of start marks the runner crashed and does NOT auto-restart", async () => {
    const cfg: RunConfig = {
      id: "c3", projectId: "p1", name: "fail",
      command: `bash -c 'exit 1'`,
      env: {}, createdAt: 0, updatedAt: 0,
    };
    const handle = await startRunner(cfg, { id: "p1", cwd: dir } as any, { registry });
    await registry.waitForStatus(handle.rid, "crashed", 5_000);
    expect(registry.get(handle.rid)!.status).toBe("crashed");
    await Bun.sleep(200);
    expect(registry.get(handle.rid)!.status).toBe("crashed");
  });
});
