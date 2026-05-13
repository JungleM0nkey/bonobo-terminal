import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import { startRunner, stopRunner } from "../../../services/projectRunner/runnerSpawner.js";
import type { RunConfig } from "../../../services/projectRunner/runnerStore.js";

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
