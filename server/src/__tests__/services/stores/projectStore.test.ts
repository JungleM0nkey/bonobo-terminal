import { describe, it, expect, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  createProject,
  addProjectScript,
  findScriptByPath,
} from "../../../services/stores/projectStore.js";

const tmpRoot = mkdtempSync(join(tmpdir(), "projectstore-test-"));

describe("findScriptByPath", () => {
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpRoot, "db-"));
    __setDbPathForTest(join(dir, "projects.db"));
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("resolves by relative path when name matches", () => {
    const proj = createProject({ name: "viz", cwd: "/home/u/viz" });
    const script = addProjectScript(proj.id, {
      name: "server/neon.html",
      content: "<!doctype html>",
      language: "html",
    });

    const hit = findScriptByPath("/home/u/viz/server/neon.html");
    expect(hit).toEqual({ projectId: proj.id, scriptId: script.id });
  });

  it("falls back to basename match when relative path doesn't match", () => {
    const proj = createProject({ name: "viz", cwd: "/home/u/viz" });
    const script = addProjectScript(proj.id, {
      name: "neon.html",
      content: "<!doctype html>",
      language: "html",
    });

    const hit = findScriptByPath("/home/u/viz/server/neon.html");
    expect(hit).toEqual({ projectId: proj.id, scriptId: script.id });
  });

  it("returns null when path is outside every project cwd", () => {
    createProject({ name: "viz", cwd: "/home/u/viz" });
    const hit = findScriptByPath("/etc/passwd");
    expect(hit).toBeNull();
  });

  it("returns null when path is in a project but no script matches", () => {
    const proj = createProject({ name: "viz", cwd: "/home/u/viz" });
    addProjectScript(proj.id, {
      name: "other.html",
      content: "<!doctype html>",
      language: "html",
    });
    const hit = findScriptByPath("/home/u/viz/neon.html");
    expect(hit).toBeNull();
  });

  it("prefers exact relative-path match over basename collision", () => {
    const proj = createProject({ name: "viz", cwd: "/home/u/viz" });
    // basename-only row created first
    const basenameOnly = addProjectScript(proj.id, {
      name: "index.html",
      content: "A",
      language: "html",
    });
    // exact relative path row created later
    const exact = addProjectScript(proj.id, {
      name: "sub/index.html",
      content: "B",
      language: "html",
    });

    const hit = findScriptByPath("/home/u/viz/sub/index.html");
    expect(hit).toEqual({ projectId: proj.id, scriptId: exact.id });
    expect(hit?.scriptId).not.toBe(basenameOnly.id);
  });

  it("picks the longest cwd prefix on nested projects", () => {
    const outer = createProject({ name: "outer", cwd: "/home/u/mono" });
    const inner = createProject({ name: "inner", cwd: "/home/u/mono/pkg" });
    addProjectScript(outer.id, {
      name: "pkg/x.html",
      content: "outer",
      language: "html",
    });
    const innerScript = addProjectScript(inner.id, {
      name: "x.html",
      content: "inner",
      language: "html",
    });

    const hit = findScriptByPath("/home/u/mono/pkg/x.html");
    expect(hit).toEqual({ projectId: inner.id, scriptId: innerScript.id });
  });

  it("returns null for empty/missing path", () => {
    expect(findScriptByPath("")).toBeNull();
  });
});

describe("createProject — tmpdir pollution guard", () => {
  // Defense-in-depth: when no test override is active (overridePath===null),
  // refuse cwds under $TMPDIR so a test that forgot __setDbPathForTest can't
  // accumulate rows in the production ~/.bonobo-terminal/projects.db. See the
  // 2026-05-13 incident where ~456 fixture rows leaked.
  const guardRoot = mkdtempSync(join(tmpdir(), "projectstore-guard-"));

  beforeEach(() => {
    __setDbPathForTest(null);
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(guardRoot, { recursive: true, force: true });
  });

  it("rejects cwd under tmpdir() when no DB override is active", () => {
    const tmpCwd = mkdtempSync(join(tmpdir(), "createproject-guard-"));
    try {
      expect(() => createProject({ name: "leaky", cwd: tmpCwd })).toThrow(
        /__setDbPathForTest/,
      );
    } finally {
      rmSync(tmpCwd, { recursive: true, force: true });
    }
  });

  it("rejects exact tmpdir() cwd", () => {
    expect(() => createProject({ name: "leaky", cwd: tmpdir() })).toThrow(
      /__setDbPathForTest/,
    );
  });

  it("allows tmpdir cwd when override is active (normal test flow)", () => {
    const dir = mkdtempSync(join(guardRoot, "db-allow-"));
    __setDbPathForTest(join(dir, "projects.db"));
    const tmpCwd = mkdtempSync(join(tmpdir(), "createproject-allow-"));
    try {
      const proj = createProject({ name: "fixture", cwd: tmpCwd });
      expect(proj.cwd).toBe(tmpCwd);
    } finally {
      rmSync(tmpCwd, { recursive: true, force: true });
    }
  });
});
