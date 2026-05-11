/**
 * Tests for the Projects API routes.
 *
 * Two responsibilities:
 *
 *   1. Lock the route-registration order. `PATCH /api/projects/reorder` must be
 *      registered BEFORE `PATCH /api/projects/:id` or Hono v4 will route the
 *      request to the parameter handler with id="reorder" (which then 404s
 *      because no such project exists). This is the bug documented in
 *      docs/investigations/project-reorder-failure.md. The first test case
 *      below is a self-contained demonstration of Hono's behavior so we
 *      catch regressions even if the routes file is restructured.
 *
 *   2. Cover validation policy for the reorder payload — happy path, empty
 *      array (200 no-op), unknown ids (400), duplicates (400), schema-fail
 *      shapes (400). Track D in the investigation doc.
 */
import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Hono } from "hono";

import {
  __setDbPathForTest,
  createProject,
  listProjects,
} from "../../services/stores/projectStore.js";
import { projectRoutes } from "../../routes/projects/projects.js";

const tmpRoot = mkdtempSync(join(tmpdir(), "projects-route-test-"));

const app = new Hono();
app.route("/api", projectRoutes);

beforeEach(() => {
  const dir = mkdtempSync(join(tmpRoot, "db-"));
  __setDbPathForTest(join(dir, "projects.db"));
});

afterAll(() => {
  __setDbPathForTest(null);
  rmSync(tmpRoot, { recursive: true, force: true });
});

function patchJson(body: unknown): RequestInit {
  return {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// ---------------------------------------------------------------------------
// 1. Hono routing precedence demonstration (self-contained)
// ---------------------------------------------------------------------------

describe("Hono v4 route precedence (regression demo)", () => {
  it("matches in registration order: param-first shadows a later static segment", async () => {
    const broken = new Hono();
    broken.patch("/projects/:id", (c) => c.json({ handler: "param", id: c.req.param("id") }));
    broken.patch("/projects/reorder", (c) => c.json({ handler: "static" }));

    const res = await broken.request("/projects/reorder", { method: "PATCH" });
    const body = await res.json() as { handler: string; id?: string };

    // Documents WHY the route order in projects.ts matters. If Hono ever changes
    // its precedence rules so static beats param regardless of registration
    // order, this test will fail loudly and the inline comment in projects.ts
    // can be revisited.
    expect(body.handler).toBe("param");
    expect(body.id).toBe("reorder");
  });

  it("static-first registration matches the static route", async () => {
    const fixed = new Hono();
    fixed.patch("/projects/reorder", (c) => c.json({ handler: "static" }));
    fixed.patch("/projects/:id", (c) => c.json({ handler: "param", id: c.req.param("id") }));

    const res = await fixed.request("/projects/reorder", { method: "PATCH" });
    const body = await res.json() as { handler: string };
    expect(body.handler).toBe("static");
  });
});

// ---------------------------------------------------------------------------
// 2. PATCH /api/projects/reorder — real route + real schemas + real store
// ---------------------------------------------------------------------------

describe("PATCH /api/projects/reorder", () => {
  it("matches the static route, not :id (regression: pre-fix returned 404)", async () => {
    // Before the fix, the request was shadowed by PATCH /:id (id="reorder")
    // and returned 404 Not Found because no project has id="reorder".
    // The static-first registration is asserted here against the real
    // routes module — moving the block back below /:id flips this red.
    const res = await app.request("/api/projects/reorder", patchJson({ orderedIds: [] }));
    expect(res.status).toBe(200);
  });

  it("reorders projects in the requested order", async () => {
    const a = createProject({ name: "alpha", cwd: tmpRoot });
    const b = createProject({ name: "beta",  cwd: tmpRoot });
    const c = createProject({ name: "gamma", cwd: tmpRoot });

    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ orderedIds: [c.id, a.id, b.id] }),
    );
    expect(res.status).toBe(200);

    const ids = listProjects().map((p) => p.id);
    expect(ids).toEqual([c.id, a.id, b.id]);
  });

  it("empty array is a 200 no-op (caller may legitimately submit no changes)", async () => {
    const a = createProject({ name: "a", cwd: tmpRoot });
    const b = createProject({ name: "b", cwd: tmpRoot });
    const before = listProjects().map((p) => p.id);

    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ orderedIds: [] }),
    );
    expect(res.status).toBe(200);
    expect(listProjects().map((p) => p.id)).toEqual(before);
    // suppress unused warnings — variables document the seeded state
    void a; void b;
  });

  it("rejects an unknown id with 400 (no silent partial reorder)", async () => {
    const a = createProject({ name: "a", cwd: tmpRoot });
    const res = await app.request(
      "/api/projects/reorder",
      patchJson({
        orderedIds: [a.id, "00000000-0000-0000-0000-000000000000"],
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toMatch(/unknown/i);
  });

  it("rejects duplicate ids with 400", async () => {
    const a = createProject({ name: "a", cwd: tmpRoot });
    const b = createProject({ name: "b", cwd: tmpRoot });
    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ orderedIds: [a.id, b.id, a.id] }),
    );
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toMatch(/duplicate/i);
  });

  it("400 when orderedIds is missing entirely", async () => {
    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ foo: 1 }),
    );
    expect(res.status).toBe(400);
  });

  it("400 when orderedIds is not an array", async () => {
    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ orderedIds: "p1,p2" }),
    );
    expect(res.status).toBe(400);
  });

  it("400 when orderedIds contains an empty string", async () => {
    const a = createProject({ name: "a", cwd: tmpRoot });
    const res = await app.request(
      "/api/projects/reorder",
      patchJson({ orderedIds: [a.id, ""] }),
    );
    expect(res.status).toBe(400);
  });

  it("400 on malformed JSON body", async () => {
    const res = await app.request("/api/projects/reorder", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{ this is not json",
    });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 3. PATCH /api/projects/:id (precedence sanity — should still work)
// ---------------------------------------------------------------------------

describe("PATCH /api/projects/:id", () => {
  it("404 when id does not exist", async () => {
    const res = await app.request(
      "/api/projects/00000000-0000-0000-0000-000000000000",
      patchJson({ name: "newname" }),
    );
    expect(res.status).toBe(404);
  });

  it("updates name on an existing project", async () => {
    const a = createProject({ name: "old", cwd: tmpRoot });
    const res = await app.request(
      `/api/projects/${a.id}`,
      patchJson({ name: "renamed" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { name: string };
    expect(body.name).toBe("renamed");
  });
});

describe("POST /api/projects/:id/sync", () => {
  it("returns 404 for an unknown project", async () => {
    const res = await app.request("/api/projects/missing-id/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });

  it("scans cwd, returns counts, and registers untracked files + scripts", async () => {
    const { mkdtempSync: mk, writeFileSync, mkdirSync } = await import("fs");
    const workDir = mk(join(tmpRoot, "sync-route-"));
    mkdirSync(join(workDir, "src"), { recursive: true });
    writeFileSync(join(workDir, "src", "a.ts"), "console.log('a')");
    writeFileSync(join(workDir, "README.md"), "# hi");

    const proj = createProject({ name: "synced", cwd: workDir });
    const res = await app.request(`/api/projects/${proj.id}/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scripts: true }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { filesAdded: number; scriptsAdded: number; alreadyTracked: number };
    expect(body.filesAdded).toBe(2);
    expect(body.scriptsAdded).toBe(2);
    expect(body.alreadyTracked).toBe(0);
  });

  it("supports scripts=false to register files only", async () => {
    const { mkdtempSync: mk, writeFileSync } = await import("fs");
    const workDir = mk(join(tmpRoot, "sync-route-no-scripts-"));
    writeFileSync(join(workDir, "x.md"), "# x");

    const proj = createProject({ name: "p", cwd: workDir });
    const res = await app.request(`/api/projects/${proj.id}/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scripts: false }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { filesAdded: number; scriptsAdded: number };
    expect(body.filesAdded).toBe(1);
    expect(body.scriptsAdded).toBe(0);
  });
});

describe("POST /api/projects/:id/move-cwd", () => {
  it("returns 404 for an unknown project", async () => {
    const res = await app.request("/api/projects/missing/move-cwd", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: "/tmp/somewhere" }),
    });
    expect(res.status).toBe(404);
  });

  it("rejects non-absolute paths", async () => {
    const proj = createProject({ name: "p", cwd: "/home/u/p" });
    const res = await app.request(`/api/projects/${proj.id}/move-cwd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: "relative/path" }),
    });
    expect(res.status).toBe(400);
  });

  it("re-anchors and auto-creates the target when moveDirectory is false", async () => {
    const { mkdtempSync: mk } = await import("fs");
    const sourceDir = mk(join(tmpRoot, "move-src-"));
    const proj = createProject({ name: "moveable", cwd: sourceDir });

    const target = join(tmpRoot, "move-dest-fresh-1");
    const res = await app.request(`/api/projects/${proj.id}/move-cwd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: target, moveDirectory: false }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { cwd: string };
    expect(body.cwd).toBe(target);

    const { existsSync } = await import("fs");
    expect(existsSync(target)).toBe(true);
    expect(existsSync(sourceDir)).toBe(true); // source untouched when not moving
  });

  it("mv's the directory when moveDirectory is true", async () => {
    const { mkdtempSync: mk, writeFileSync, existsSync, readFileSync } = await import("fs");
    const sourceDir = mk(join(tmpRoot, "move-src-"));
    writeFileSync(join(sourceDir, "hello.txt"), "world");

    const proj = createProject({ name: "moveable", cwd: sourceDir });
    const target = join(tmpRoot, "move-dest-mv-1");

    const res = await app.request(`/api/projects/${proj.id}/move-cwd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: target, moveDirectory: true }),
    });
    expect(res.status).toBe(200);
    expect(existsSync(sourceDir)).toBe(false);
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(join(target, "hello.txt"), "utf8")).toBe("world");
  });

  it("rejects moveDirectory when the destination already exists", async () => {
    const { mkdtempSync: mk } = await import("fs");
    const sourceDir = mk(join(tmpRoot, "move-src-"));
    const targetDir = mk(join(tmpRoot, "move-dest-collide-"));
    const proj = createProject({ name: "p", cwd: sourceDir });

    const res = await app.request(`/api/projects/${proj.id}/move-cwd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: targetDir, moveDirectory: true }),
    });
    expect(res.status).toBe(409);
  });

  it("is a no-op when the new cwd equals the current cwd", async () => {
    const { mkdtempSync: mk } = await import("fs");
    const sourceDir = mk(join(tmpRoot, "move-noop-"));
    const proj = createProject({ name: "p", cwd: sourceDir });

    const res = await app.request(`/api/projects/${proj.id}/move-cwd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: sourceDir }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { cwd: string };
    expect(body.cwd).toBe(sourceDir);
  });
});
