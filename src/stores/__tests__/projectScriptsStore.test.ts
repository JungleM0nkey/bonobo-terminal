import { describe, it, expect, beforeEach, mock } from "bun:test";
import type { ProjectScript, ProjectSummary } from "../../services/projectApi";

// We have to mock the projectApi module before importing the store so it picks
// up the stubbed `fetchProjectScripts`.
const scriptsByProject = new Map<string, ProjectScript[]>();
let fetchCalls = 0;

mock.module("../../services/projectApi", () => ({
  fetchProjectScripts: async (id: string) => {
    fetchCalls++;
    return scriptsByProject.get(id) ?? [];
  },
}));

const { useProjectScriptsStore, __resetProjectScriptsStoreForTests } = await import(
  "../projectScriptsStore"
);
const { useProjectStore } = await import("../projectStore");

function setProject(id: string, cwd: string): void {
  useProjectStore.setState({
    projects: [
      {
        id,
        name: id,
        cwd,
        description: null,
        tags: [],
        autoDetected: false,
        createdAt: 0,
        updatedAt: 0,
        fileCount: 0,
        scriptCount: 0,
        conversationCount: 0,
        languageCounts: {},
      } as ProjectSummary,
    ],
  });
}

function script(overrides: Partial<ProjectScript>): ProjectScript {
  return {
    id: overrides.id ?? "s1",
    projectId: overrides.projectId ?? "p1",
    name: overrides.name ?? "scripts/build.ts",
    content: overrides.content ?? "",
    language: overrides.language ?? "typescript",
    lastRunAt: null,
    lastExitCode: null,
    createdAt: overrides.createdAt ?? 1,
    conversationId: null,
  };
}

describe("projectScriptsStore", () => {
  beforeEach(() => {
    __resetProjectScriptsStoreForTests();
    scriptsByProject.clear();
    fetchCalls = 0;
  });

  it("loadForProject is a no-op when scripts are already cached", async () => {
    scriptsByProject.set("p1", [script({ id: "s1" })]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    await useProjectScriptsStore.getState().loadForProject("p1");
    expect(fetchCalls).toBe(1);
  });

  it("invalidate forces a refetch on the next loadForProject", async () => {
    scriptsByProject.set("p1", [script({ id: "s1" })]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    useProjectScriptsStore.getState().invalidate("p1");
    await useProjectScriptsStore.getState().loadForProject("p1");
    expect(fetchCalls).toBe(2);
  });

  it("pathIndex resolves relative names against project cwd", async () => {
    setProject("p1", "/home/u/app");
    scriptsByProject.set("p1", [
      script({ id: "s1", name: "scripts/build.ts" }),
      script({ id: "s2", name: "deploy.sh" }),
    ]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    const idx = useProjectScriptsStore.getState().pathIndex("p1");
    expect(idx.get("/home/u/app/scripts/build.ts")).toBe("s1");
    expect(idx.get("/home/u/app/deploy.sh")).toBe("s2");
  });

  it("pathIndex memoizes per-scripts array reference", async () => {
    setProject("p1", "/home/u/app");
    scriptsByProject.set("p1", [script({ id: "s1" })]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    const a = useProjectScriptsStore.getState().pathIndex("p1");
    const b = useProjectScriptsStore.getState().pathIndex("p1");
    expect(a).toBe(b);
  });

  it("pathIndex re-computes after invalidate + reload", async () => {
    setProject("p1", "/home/u/app");
    scriptsByProject.set("p1", [script({ id: "s1" })]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    const a = useProjectScriptsStore.getState().pathIndex("p1");
    useProjectScriptsStore.getState().invalidate("p1");
    scriptsByProject.set("p1", [script({ id: "s1" }), script({ id: "s2", name: "extra.ts" })]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    const b = useProjectScriptsStore.getState().pathIndex("p1");
    expect(a).not.toBe(b);
    expect(b.size).toBe(2);
  });

  it("pathIndex prefers the most-recently-created script on path collisions", async () => {
    setProject("p1", "/home/u/app");
    scriptsByProject.set("p1", [
      script({ id: "older", name: "x.ts", createdAt: 1 }),
      script({ id: "newer", name: "x.ts", createdAt: 99 }),
    ]);
    await useProjectScriptsStore.getState().loadForProject("p1");
    const idx = useProjectScriptsStore.getState().pathIndex("p1");
    expect(idx.get("/home/u/app/x.ts")).toBe("newer");
  });
});
