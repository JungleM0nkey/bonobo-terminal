// server/src/__tests__/routes/projects/projectRunnerRunners.test.ts
import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { registerProjectRunnerRoutes } from "../../../routes/projects/projectRunnerRoutes.js";
import { __setDbPathForTest, createProject } from "../../../services/stores/projectStore.js";

const HAS_BWRAP = await Bun.$`which bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
const maybe = HAS_BWRAP ? describe : describe.skip;

maybe("projectRunnerRoutes (runner lifecycle)", () => {
  let app: Hono;
  let projectId: string;
  let configId: string;
  let cwd: string;
  let dbRoot: string;

  beforeAll(() => {
    // Isolate projects.db so per-test `createProject({name:"fx-runner",...})`
    // doesn't accumulate rows in the production ~/.bonobo-terminal/projects.db.
    dbRoot = mkdtempSync(join(tmpdir(), "rcfg-run-db-"));
    __setDbPathForTest(join(dbRoot, "projects.db"));
    app = new Hono();
    registerProjectRunnerRoutes(app);
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(dbRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    cwd = mkdtempSync(join(tmpdir(), "rcfg-run-"));
    const project = createProject({ name: "fx-runner", cwd });
    projectId = project.id;
    const res = await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "ok",
        command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})'`,
        env: {},
      }),
    });
    configId = (await res.json() as any).id;
  });

  async function waitForStatus(rid: string, target: string, ms = 12_000): Promise<string> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const list = await (await app.request(`/api/projects/${projectId}/runners`)).json() as any[];
      const found = list.find(r => r.rid === rid);
      if (found?.status === target) return target;
      if (found && ["exited", "crashed"].includes(found.status) && found.status !== target) {
        return found.status;
      }
      await Bun.sleep(200);
    }
    throw new Error(`waitForStatus timeout for ${target}`);
  }

  test("POST /runners starts; GET lists; DELETE stops", async () => {
    const start = await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    });
    expect(start.status).toBe(201);
    const runner = await start.json() as any;
    expect(runner.rid).toBeTruthy();
    expect(typeof runner.previewToken).toBe("string");
    await waitForStatus(runner.rid, "running");
    const list = await (await app.request(`/api/projects/${projectId}/runners`)).json() as any[];
    expect(list.find(r => r.rid === runner.rid)).toBeDefined();
    const stop = await app.request(`/api/projects/${projectId}/runners/${runner.rid}`, { method: "DELETE" });
    expect(stop.status).toBe(204);
  });

  test("duplicate start for same config → 409", async () => {
    const first = await (await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    })).json() as any;
    await waitForStatus(first.rid, "running");

    const dup = await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    });
    expect(dup.status).toBe(409);
    // cleanup
    await app.request(`/api/projects/${projectId}/runners/${first.rid}`, { method: "DELETE" });
  });

  test("logs SSE delivers tail + status events", async () => {
    const start = await (await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    })).json() as any;
    await waitForStatus(start.rid, "running");

    const logsRes = await app.request(`/api/projects/${projectId}/runners/${start.rid}/logs`);
    expect(logsRes.status).toBe(200);
    expect(logsRes.headers.get("content-type")).toContain("text/event-stream");
    // Read first chunk
    const reader = logsRes.body!.getReader();
    const { value } = await Promise.race([
      reader.read(),
      Bun.sleep(2000).then(() => ({ value: new Uint8Array() })),
    ]) as { value: Uint8Array };
    const text = new TextDecoder().decode(value);
    // Either log frames OR a status frame should appear in the initial drain.
    expect(text).toMatch(/event: (log|status)/);
    await reader.cancel();

    await app.request(`/api/projects/${projectId}/runners/${start.rid}`, { method: "DELETE" });
  });
});
