import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { registerProjectRunnerRoutes } from "../../../routes/projects/projectRunnerRoutes.js";
import { __setDbPathForTest, createProject } from "../../../services/stores/projectStore.js";

describe("projectRunnerRoutes (run-configs)", () => {
  let app: Hono;
  let cwd: string;
  let projectId: string;
  let dbRoot: string;

  beforeAll(() => {
    // Isolate projects.db so per-test `createProject({name:"fixture",...})`
    // doesn't accumulate rows in the production ~/.bonobo-terminal/projects.db.
    dbRoot = mkdtempSync(join(tmpdir(), "rcfg-routes-db-"));
    __setDbPathForTest(join(dbRoot, "projects.db"));
    app = new Hono();
    registerProjectRunnerRoutes(app);
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(dbRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "rcfg-routes-"));
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    writeFileSync(join(cwd, "bun.lock"), "");
    const project = createProject({ name: "fixture", cwd });
    projectId = project.id;
  });

  test("POST /api/projects/:id/run-configs creates a config", async () => {
    const res = await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "fe", command: "bun run dev", env: {} }),
    });
    expect(res.status).toBe(201);
    const body = await res.json() as any;
    expect(body.id).toMatch(/^[0-9A-Z]{26}$/);
    expect(body.command).toBe("bun run dev");
  });

  test("GET /api/projects/:id/run-configs/suggestions detects from cwd", async () => {
    const res = await app.request(`/api/projects/${projectId}/run-configs/suggestions`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.suggestions[0].framework).toBe("bun");
  });

  test("GET /api/projects/:id/run-configs lists project configs", async () => {
    await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "a", command: "echo a", env: {} }),
    });
    const res = await app.request(`/api/projects/${projectId}/run-configs`);
    expect(res.status).toBe(200);
    const list = await res.json() as any[];
    expect(list.length).toBeGreaterThan(0);
  });

  test("PATCH updates fields", async () => {
    const created = await (await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", command: "x", env: {} }),
    })).json() as any;
    const patched = await app.request(`/api/projects/${projectId}/run-configs/${created.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "y" }),
    });
    expect(patched.status).toBe(200);
    expect((await patched.json() as any).command).toBe("y");
  });

  test("DELETE removes the config", async () => {
    const created = await (await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", command: "x", env: {} }),
    })).json() as any;
    const del = await app.request(`/api/projects/${projectId}/run-configs/${created.id}`, { method: "DELETE" });
    expect(del.status).toBe(204);
  });

  test("404 on unknown project", async () => {
    const res = await app.request(`/api/projects/nonexistent/run-configs`);
    expect(res.status).toBe(404);
  });
});
