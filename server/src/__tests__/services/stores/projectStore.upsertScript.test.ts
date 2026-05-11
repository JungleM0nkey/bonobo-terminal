/**
 * Tests for upsertProjectScript + updateProject cwd-recompute behavior added
 * in the project-management tools work.
 */

import { describe, it, expect, beforeEach, afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  createProject,
  upsertProjectScript,
  addFileToProject,
  listProjectScripts,
  listProjectFiles,
  updateProject,
  walkProjectCwd,
} from "../../../services/stores/projectStore.js";
import { writeFileSync } from "fs";

let tmpRoot: string;

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "projstore-upsert-test-"));
});

afterAll(() => {
  __setDbPathForTest(null);
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("upsertProjectScript", () => {
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpRoot, "db-"));
    __setDbPathForTest(join(dir, "projects.db"));
  });

  it("inserts a new row when (project_id, name) is unseen", () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    const row = upsertProjectScript(proj.id, { name: "src/main.ts", content: "x", language: "typescript" });
    expect(row.name).toBe("src/main.ts");
    expect(row.content).toBe("x");
    expect(listProjectScripts(proj.id)).toHaveLength(1);
  });

  it("updates the existing row when (project_id, name) collides", () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    upsertProjectScript(proj.id, { name: "src/main.ts", content: "v1", language: "typescript" });
    upsertProjectScript(proj.id, { name: "src/main.ts", content: "v2", language: "typescript" });
    upsertProjectScript(proj.id, { name: "src/main.ts", content: "v3", language: "typescript" });
    const scripts = listProjectScripts(proj.id);
    expect(scripts).toHaveLength(1);
    expect(scripts[0].content).toBe("v3");
  });

  it("scopes upsert to project_id (same name in another project is independent)", () => {
    const a = createProject({ name: "a", cwd: "/home/u/a" });
    const b = createProject({ name: "b", cwd: "/home/u/b" });
    upsertProjectScript(a.id, { name: "shared.ts", content: "aaa", language: "typescript" });
    upsertProjectScript(b.id, { name: "shared.ts", content: "bbb", language: "typescript" });
    expect(listProjectScripts(a.id)[0].content).toBe("aaa");
    expect(listProjectScripts(b.id)[0].content).toBe("bbb");
  });
});

describe("updateProject cwd recompute", () => {
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpRoot, "db-"));
    __setDbPathForTest(join(dir, "projects.db"));
  });

  it("recomputes relative_path on tracked files when cwd changes", () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/old" });
    addFileToProject(proj.id, {
      path: "/home/u/old/src/a.ts",
      relativePath: "src/a.ts",
      sourceTool: "write_file",
    });
    addFileToProject(proj.id, {
      path: "/home/u/old/README.md",
      relativePath: "README.md",
      sourceTool: "write_file",
    });

    updateProject(proj.id, { cwd: "/home/u/old" }); // no-op
    let files = listProjectFiles(proj.id);
    expect(files.find((f) => f.path.endsWith("a.ts"))?.relativePath).toBe("src/a.ts");

    // Simulate moving the project to a different cwd: a.ts now lives in /new/src
    updateProject(proj.id, { cwd: "/home/u/new" });
    files = listProjectFiles(proj.id);
    const a = files.find((f) => f.path.endsWith("a.ts"));
    // Path still absolute and unchanged; relative is recomputed (outside new cwd → falls back to abs)
    expect(a?.relativePath).toBe("/home/u/old/src/a.ts");
  });

  it("recomputes relative_path correctly when files DO live under new cwd", () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/proj" });
    addFileToProject(proj.id, {
      path: "/home/u/proj/sub/file.ts",
      relativePath: "sub/file.ts",
      sourceTool: "write_file",
    });
    // New cwd is an ancestor — relative_path should now include the extra segment.
    updateProject(proj.id, { cwd: "/home/u" });
    const f = listProjectFiles(proj.id)[0];
    expect(f.relativePath).toBe("proj/sub/file.ts");
  });
});

describe("walkProjectCwd", () => {
  let workDir: string;

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpRoot, "db-"));
    __setDbPathForTest(join(dir, "projects.db"));
    workDir = mkdtempSync(join(tmpRoot, "work-"));
  });

  it("returns untracked files and skips ignored dirs", () => {
    mkdirSync(join(workDir, "src"), { recursive: true });
    mkdirSync(join(workDir, "node_modules", "x"), { recursive: true });
    writeFileSync(join(workDir, "src", "a.ts"), "x");
    writeFileSync(join(workDir, "README.md"), "x");
    writeFileSync(join(workDir, "node_modules", "x", "pkg.json"), "{}");

    const proj = createProject({ name: "walk", cwd: workDir });
    addFileToProject(proj.id, {
      path: join(workDir, "README.md"),
      relativePath: "README.md",
      sourceTool: "write_file",
    });

    const result = walkProjectCwd(proj.id);
    const relPaths = result.candidates.map((c) => c.relPath).sort();
    expect(relPaths).toEqual(["src/a.ts"]);
    expect(result.trackedRelPaths.has("README.md")).toBe(true);
    expect(result.truncated).toBe(false);
  });

  it("returns empty candidates when cwd doesn't exist", () => {
    const proj = createProject({ name: "missing", cwd: "/nope/does/not/exist-projmgr-tests" });
    const result = walkProjectCwd(proj.id);
    expect(result.candidates).toEqual([]);
  });
});
