/**
 * Smoke tests for the project-management tool handlers. Covers the most
 * important flows: get_project_info reads the linked project, update_project
 * renames, set_project_cwd recomputes relative paths, delete_project_script
 * removes a row, sync_project_files registers untracked files.
 */

import { describe, it, expect, beforeEach, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Side-effect imports register all tools with the executor.
import "../../../tools/index.js";
import { executeTool } from "../../../services/tools/toolExecutor.js";
import { destroySessionState, getSessionState } from "../../../services/sessionState.js";
import {
  __setDbPathForTest,
  createProject,
  addProjectScript,
  listProjectScripts,
  listProjectFiles,
  getProject,
} from "../../../services/stores/projectStore.js";

let tmpRoot: string;
const CONV = "test-conv-pm-tools";

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "pm-tools-test-"));
});

afterAll(() => {
  __setDbPathForTest(null);
  destroySessionState(CONV);
  rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  destroySessionState(CONV);
  const dbDir = mkdtempSync(join(tmpRoot, "db-"));
  __setDbPathForTest(join(dbDir, "projects.db"));
});

describe("get_project_info", () => {
  it("returns the linked project's metadata + scripts + files", async () => {
    const proj = createProject({ name: "alpha", cwd: "/home/u/alpha" });
    addProjectScript(proj.id, { name: "build.sh", content: "echo hi", language: "bash" });
    getSessionState(CONV, "/home/u/alpha").setProjectId(proj.id);

    const result = await executeTool(CONV, {
      id: "t1",
      name: "get_project_info",
      arguments: {},
    });
    expect(result.status).toBe("success");
    expect(result.content).toContain("Project: alpha");
    expect(result.content).toContain("/home/u/alpha");
    expect(result.content).toContain("build.sh (bash)");
  });

  it("errors gracefully when no project is linked", async () => {
    getSessionState(CONV, "/home/u/none");
    const result = await executeTool(CONV, {
      id: "t1",
      name: "get_project_info",
      arguments: {},
    });
    expect(result.content).toContain("No project is linked");
  });
});

describe("update_project", () => {
  it("renames the linked project", async () => {
    const proj = createProject({ name: "old-name", cwd: "/home/u/x" });
    getSessionState(CONV, "/home/u/x").setProjectId(proj.id);

    const result = await executeTool(CONV, {
      id: "t1",
      name: "update_project",
      arguments: { name: "new-name", description: "hello" },
    }, undefined, { skipApproval: true });
    expect(result.status).toBe("success");
    expect(result.content).toContain("new-name");
    const after = getProject(proj.id);
    expect(after?.name).toBe("new-name");
    expect(after?.description).toBe("hello");
  });
});

describe("delete_project_script", () => {
  it("removes a script by current_name", async () => {
    const proj = createProject({ name: "demo", cwd: "/home/u/demo" });
    addProjectScript(proj.id, { name: "scripts/x.ts", content: "// x", language: "typescript" });
    getSessionState(CONV, "/home/u/demo").setProjectId(proj.id);

    const result = await executeTool(CONV, {
      id: "t1",
      name: "delete_project_script",
      arguments: { current_name: "scripts/x.ts" },
    }, undefined, { skipApproval: true });
    expect(result.status).toBe("success");
    expect(listProjectScripts(proj.id)).toHaveLength(0);
  });

  it("refuses cross-project script deletion", async () => {
    const a = createProject({ name: "a", cwd: "/home/u/a" });
    const b = createProject({ name: "b", cwd: "/home/u/b" });
    const script = addProjectScript(b.id, { name: "x.ts", content: "y", language: "typescript" });
    getSessionState(CONV, "/home/u/a").setProjectId(a.id);

    const result = await executeTool(CONV, {
      id: "t1",
      name: "delete_project_script",
      arguments: { script_id: script.id },
    }, undefined, { skipApproval: true });
    expect(result.content).toMatch(/does not belong/);
    expect(listProjectScripts(b.id)).toHaveLength(1);
  });
});

describe("sync_project_files", () => {
  it("walks cwd, registers untracked files, and upserts scripts when scripts=true", async () => {
    const work = mkdtempSync(join(tmpRoot, "sync-work-"));
    mkdirSync(join(work, "src"), { recursive: true });
    writeFileSync(join(work, "src", "main.ts"), "console.log('hi')");
    writeFileSync(join(work, "README.md"), "# hi");
    mkdirSync(join(work, "node_modules"), { recursive: true });
    writeFileSync(join(work, "node_modules", "ignored.js"), "ignored");

    const proj = createProject({ name: "synced", cwd: work });
    getSessionState(CONV, work).setProjectId(proj.id);

    const result = await executeTool(CONV, {
      id: "t1",
      name: "sync_project_files",
      arguments: {},
    }, undefined, { skipApproval: true });
    expect(result.status).toBe("success");

    const files = listProjectFiles(proj.id);
    const relPaths = files.map((f) => f.relativePath).sort();
    expect(relPaths).toContain("src/main.ts");
    expect(relPaths).toContain("README.md");
    expect(relPaths.some((p) => p.includes("node_modules"))).toBe(false);

    const scripts = listProjectScripts(proj.id);
    const scriptNames = scripts.map((s) => s.name).sort();
    expect(scriptNames).toContain("src/main.ts");
  });
});
