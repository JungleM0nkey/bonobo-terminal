/**
 * Verifies that handleWriteFile now upserts a project_scripts row alongside
 * the project_files row — the fix that lets the live-write editor wire up
 * on subsequent writes to the same path.
 */

import { describe, it, expect, beforeEach, afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  createProject,
  listProjectScripts,
  listProjectFiles,
} from "../../../services/stores/projectStore.js";
import { onToolExecuted } from "../../../services/stores/projectTracker.js";

let tmpRoot: string;

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "projtracker-test-"));
});

afterAll(() => {
  __setDbPathForTest(null);
  rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  const dir = mkdtempSync(join(tmpRoot, "db-"));
  __setDbPathForTest(join(dir, "projects.db"));
});

describe("projectTracker.handleWriteFile + script upsert", () => {
  it("creates BOTH a project_files row AND a project_scripts row when write_file lands under project cwd", async () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    await onToolExecuted({
      toolName: "write_file",
      args: { path: "/home/u/demo/src/main.ts", content: "console.log('hi')" },
      result: "ok",
      convId: "conv-1",
      cwd: "/home/u/demo",
      timestamp: Date.now(),
      projectId: proj.id,
    });

    const files = listProjectFiles(proj.id);
    const scripts = listProjectScripts(proj.id);
    expect(files).toHaveLength(1);
    expect(files[0].relativePath).toBe("src/main.ts");
    expect(scripts).toHaveLength(1);
    expect(scripts[0].name).toBe("src/main.ts");
    expect(scripts[0].content).toBe("console.log('hi')");
  });

  it("upserts on subsequent writes to the same path (no duplicate script row)", async () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    for (const content of ["v1", "v2", "v3"]) {
      await onToolExecuted({
        toolName: "write_file",
        args: { path: "/home/u/demo/build.sh", content },
        result: "ok",
        convId: "conv-1",
        cwd: "/home/u/demo",
        timestamp: Date.now(),
        projectId: proj.id,
      });
    }
    const scripts = listProjectScripts(proj.id);
    expect(scripts).toHaveLength(1);
    expect(scripts[0].content).toBe("v3");
  });

  it("does NOT add a script row when the file is outside the project cwd", async () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    await onToolExecuted({
      toolName: "write_file",
      args: { path: "/tmp/scratch.txt", content: "x" },
      result: "ok",
      convId: "conv-1",
      cwd: "/home/u/demo",
      timestamp: Date.now(),
      projectId: proj.id,
    });
    const scripts = listProjectScripts(proj.id);
    expect(scripts).toHaveLength(0);
  });
});
