// server/src/__tests__/routes/projects/projectRunnerPreview.test.ts
import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { registerProjectRunnerRoutes } from "../../../routes/projects/projectRunnerRoutes.js";
import { __setDbPathForTest, createProject } from "../../../services/stores/projectStore.js";

const HAS_BWRAP = await Bun.$`which bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
const maybe = HAS_BWRAP ? describe : describe.skip;

maybe("projectRunnerRoutes (preview)", () => {
  let app: Hono;
  let projectId: string;
  let configId: string;
  let runner: any;
  let dbRoot: string;

  beforeAll(() => {
    // Isolate projects.db so per-test `createProject({name:"preview-fx",...})`
    // doesn't accumulate rows in the production ~/.bonobo-terminal/projects.db.
    dbRoot = mkdtempSync(join(tmpdir(), "preview-db-"));
    __setDbPathForTest(join(dbRoot, "projects.db"));
    app = new Hono();
    registerProjectRunnerRoutes(app);
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(dbRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const cwd = mkdtempSync(join(tmpdir(), "preview-"));
    const project = createProject({ name: "preview-fx", cwd });
    projectId = project.id;
    configId = (await (await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "ok",
        command: `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok-preview")})'`,
        env: {},
      }),
    })).json() as any).id;
    runner = await (await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    })).json() as any;
    // wait briefly for the runner to bind
    for (let i = 0; i < 60; i++) {
      const list = await (await app.request(`/api/projects/${projectId}/runners`)).json() as any[];
      if (list.find((r: any) => r.rid === runner.rid && r.status === "running")) break;
      await Bun.sleep(200);
    }
  });

  test("POST /preview/seal-cookie returns 204 + scoped Set-Cookie", async () => {
    const res = await app.request(`/api/projects/${projectId}/runners/${runner.rid}/preview/seal-cookie`, { method: "POST" });
    expect(res.status).toBe(204);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`bonobo_preview_${runner.rid}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/api/projects/");
    // cleanup
    await app.request(`/api/projects/${projectId}/runners/${runner.rid}`, { method: "DELETE" });
  });

  test("GET /preview/ with valid token returns upstream body + sandbox CSP", async () => {
    const url = `/api/projects/${projectId}/runners/${runner.rid}/preview/?previewToken=${runner.previewToken}`;
    const res = await app.request(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok-preview");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    await app.request(`/api/projects/${projectId}/runners/${runner.rid}`, { method: "DELETE" });
  });

  test("GET /preview/ without token returns 401", async () => {
    const url = `/api/projects/${projectId}/runners/${runner.rid}/preview/`;
    const res = await app.request(url);
    expect(res.status).toBe(401);
    await app.request(`/api/projects/${projectId}/runners/${runner.rid}`, { method: "DELETE" });
  });
});
