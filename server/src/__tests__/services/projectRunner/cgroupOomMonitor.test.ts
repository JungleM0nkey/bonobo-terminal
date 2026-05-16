import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  createCgroupOomMonitor,
  _resetOomMonitorWarnLatchForTest,
} from "../../../services/projectRunner/cgroupOomMonitor.js";

// ---------------------------------------------------------------------------
// Pure unit tests — no real cgroup writes. Uses tmpfile-injected memory.events.
// ---------------------------------------------------------------------------

describe("createCgroupOomMonitor", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "oommon-"));
    _resetOomMonitorWarnLatchForTest();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("non-resolvable cgroup path → returns no-op dispose, no throw, no fire", async () => {
    let fired = 0;
    // Direct memoryEvents path injection that does NOT exist on disk.
    const monitor = createCgroupOomMonitor(
      999_999, // unlikely PID
      () => { fired++; },
      {
        intervalMs: 30,
        paths: { memoryEvents: join(dir, "does-not-exist", "memory.events") },
      },
    );
    // Give the async resolver a tick to log + return no-op.
    await Bun.sleep(120);
    expect(fired).toBe(0);
    // dispose() must be idempotent + non-throwing even when no timer started.
    expect(() => monitor.dispose()).not.toThrow();
    expect(() => monitor.dispose()).not.toThrow();
  });

  test("non-cgroup-v2 /proc/<pid>/cgroup → no-op", async () => {
    const procPath = join(dir, "cgroup");
    // cgroup v1 style — multiple controller lines, no `0::/...`.
    writeFileSync(procPath, "11:cpu,cpuacct:/user.slice\n10:memory:/user.slice\n", "utf8");
    let fired = 0;
    const monitor = createCgroupOomMonitor(
      12345,
      () => { fired++; },
      { intervalMs: 30, paths: { procCgroup: procPath, cgroupRoot: dir } },
    );
    await Bun.sleep(120);
    expect(fired).toBe(0);
    monitor.dispose();
  });

  test("oom_kill increment fires onOom; baseline seeded from initial read", async () => {
    const eventsPath = join(dir, "memory.events");
    // Seed baseline at 0.
    writeFileSync(
      eventsPath,
      "low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\n",
      "utf8",
    );
    const fired: Array<{ count: number; cgroupPath: string }> = [];
    const monitor = createCgroupOomMonitor(
      4321,
      (info) => { fired.push(info); },
      { intervalMs: 30, paths: { memoryEvents: eventsPath } },
    );
    // Let the seed read settle.
    await Bun.sleep(80);
    expect(fired.length).toBe(0);

    // Bump oom_kill to 1 → expect a fire on the next poll.
    writeFileSync(
      eventsPath,
      "low 0\nhigh 0\nmax 0\noom 1\noom_kill 1\n",
      "utf8",
    );
    await Bun.sleep(120);
    expect(fired.length).toBe(1);
    expect(fired[0].count).toBe(1);
    expect(fired[0].cgroupPath).toBe(eventsPath);

    // Further bump to 2 → second fire.
    writeFileSync(
      eventsPath,
      "low 0\nhigh 0\nmax 0\noom 2\noom_kill 2\n",
      "utf8",
    );
    await Bun.sleep(120);
    expect(fired.length).toBe(2);
    expect(fired[1].count).toBe(2);

    monitor.dispose();
  });

  test("dispose() stops the poll loop", async () => {
    const eventsPath = join(dir, "memory.events");
    writeFileSync(eventsPath, "oom_kill 0\n", "utf8");
    let fired = 0;
    const monitor = createCgroupOomMonitor(
      111,
      () => { fired++; },
      { intervalMs: 20, paths: { memoryEvents: eventsPath } },
    );
    await Bun.sleep(60);
    monitor.dispose();

    // After dispose, increment should NOT fire.
    writeFileSync(eventsPath, "oom_kill 5\n", "utf8");
    await Bun.sleep(80);
    expect(fired).toBe(0);
  });

  test("resolveMemoryEventsPath parses cgroup v2 line shape correctly", async () => {
    // Test the production /proc/<pid>/cgroup parser path with a v2-shaped file.
    const procPath = join(dir, "cgroup");
    const scopeRel = "/user.slice/user-1000.slice/user@1000.service/app.slice/run-u42.scope";
    writeFileSync(procPath, `0::${scopeRel}\n`, "utf8");
    // Pre-create the resolved memory.events so existsSync passes.
    const scopeDir = join(dir, scopeRel);
    require("fs").mkdirSync(scopeDir, { recursive: true });
    const eventsPath = join(scopeDir, "memory.events");
    writeFileSync(eventsPath, "oom_kill 0\n", "utf8");

    const fired: number[] = [];
    const monitor = createCgroupOomMonitor(
      1, // pid value unused because procCgroup is overridden
      (info) => fired.push(info.count),
      { intervalMs: 30, paths: { procCgroup: procPath, cgroupRoot: dir } },
    );
    await Bun.sleep(80); // baseline seed
    writeFileSync(eventsPath, "oom_kill 7\n", "utf8");
    await Bun.sleep(120);
    expect(fired).toEqual([7]);
    monitor.dispose();
  });

  test("missing memory.events mid-flight → monitor self-disposes silently", async () => {
    const eventsPath = join(dir, "memory.events");
    writeFileSync(eventsPath, "oom_kill 0\n", "utf8");
    let fired = 0;
    const monitor = createCgroupOomMonitor(
      222,
      () => { fired++; },
      { intervalMs: 20, paths: { memoryEvents: eventsPath } },
    );
    await Bun.sleep(60);
    // Yank the file — simulates scope unit released after process exit.
    rmSync(eventsPath, { force: true });
    await Bun.sleep(80);
    // No throw, no spurious fire.
    expect(fired).toBe(0);
    monitor.dispose();
  });
});
