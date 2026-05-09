import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  listProjects,
  getProject,
  createProject,
  listProjectScripts,
} from "../../../services/stores/projectStore.js";
import { onToolExecuted } from "../../../services/stores/projectTracker.js";

const tmpRoot = mkdtempSync(join(tmpdir(), "projecttracker-test-"));

beforeEach(() => {
  const dir = mkdtempSync(join(tmpRoot, "db-"));
  __setDbPathForTest(join(dir, "projects.db"));
});

afterAll(() => {
  __setDbPathForTest(null);
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("projectTracker: trivial-script guard", () => {
  it("ignores `echo hello` (10 chars) — the off-by-one regression", async () => {
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "echo hello" },
      result: "",
      convId: "test-conv",
      cwd: "/home/u/visualizer",
      timestamp: Date.now(),
    });
    expect(listProjects()).toEqual([]);
  });

  it("ignores whitespace-padded trivial scripts", async () => {
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "   echo a   \n" },
      result: "",
      convId: "test-conv",
      cwd: "/home/u/visualizer",
      timestamp: Date.now(),
    });
    expect(listProjects()).toEqual([]);
  });

  it("still tracks non-trivial scripts (>10 chars after trim)", async () => {
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "echo hello world" },
      result: "",
      convId: "test-conv",
      cwd: "/home/u/visualizer",
      timestamp: Date.now(),
    });
    const projs = listProjects();
    expect(projs).toHaveLength(1);
    expect(projs[0].name).toBe("visualizer");
    expect(listProjectScripts(projs[0].id)).toHaveLength(1);
  });

  it("ignores trivial run_code snippets", async () => {
    await onToolExecuted({
      toolName: "run_code",
      args: { code: "print(1)", language: "python" },
      result: "{}",
      convId: "test-conv",
      cwd: "/home/u/visualizer",
      timestamp: Date.now(),
    });
    expect(listProjects()).toEqual([]);
  });
});

describe("projectTracker: HOME-cwd guard", () => {
  const originalHome = process.env.HOME;
  beforeEach(() => {
    process.env.HOME = "/home/fakeuser";
  });
  afterAll(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
  });

  it("does not auto-create a project when cwd === $HOME (no projectId)", async () => {
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "this script is long enough to pass the length guard" },
      result: "",
      convId: "test-conv",
      cwd: "/home/fakeuser",
      timestamp: Date.now(),
    });
    expect(listProjects()).toEqual([]);
  });

  it("does not auto-create a project when cwd is filesystem root", async () => {
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "this script is long enough to pass the length guard" },
      result: "",
      convId: "test-conv",
      cwd: "/",
      timestamp: Date.now(),
    });
    expect(listProjects()).toEqual([]);
  });

  it("still records artifacts when an explicit projectId is supplied (HOME guard is auto-only)", async () => {
    const proj = createProject({ name: "manual", cwd: "/home/fakeuser" });
    await onToolExecuted({
      toolName: "exec_script",
      args: { script: "this script is long enough to pass the length guard" },
      result: "",
      convId: "test-conv",
      cwd: "/home/fakeuser",
      timestamp: Date.now(),
      projectId: proj.id,
    });
    const after = getProject(proj.id);
    expect(after).toBeTruthy();
    expect(listProjectScripts(proj.id)).toHaveLength(1);
  });
});
