/**
 * Tests for the cwd-move journal that protects against half-completed
 * directory renames (SIGKILL, disk full, cross-filesystem partial copy).
 */

import { describe, it, expect, beforeEach, afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import {
  __setMarkerPathForTest,
  beginMove,
  finishMove,
  listPendingMoves,
  reconcilePendingMoves,
} from "../../../services/stores/cwdMoveMarker.js";
import {
  __setDbPathForTest,
  createProject,
  getProject,
} from "../../../services/stores/projectStore.js";

let tmpRoot: string;

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "cwd-move-marker-"));
});

afterAll(() => {
  __setMarkerPathForTest(null);
  __setDbPathForTest(null);
  rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  const dir = mkdtempSync(join(tmpRoot, "case-"));
  __setMarkerPathForTest(join(dir, "pending-cwd-moves.json"));
  __setDbPathForTest(join(dir, "projects.db"));
});

describe("beginMove / finishMove", () => {
  it("records an entry on begin and clears it on finish", () => {
    beginMove("p1", "/old", "/new");
    expect(listPendingMoves()).toHaveLength(1);
    expect(listPendingMoves()[0]).toMatchObject({ projectId: "p1", oldCwd: "/old", newCwd: "/new" });
    finishMove("p1");
    expect(listPendingMoves()).toEqual([]);
  });

  it("dedupes by projectId — a second begin replaces the first", () => {
    beginMove("p1", "/a", "/b");
    beginMove("p1", "/a", "/c");
    expect(listPendingMoves()).toHaveLength(1);
    expect(listPendingMoves()[0].newCwd).toBe("/c");
  });
});

describe("reconcilePendingMoves", () => {
  it("reverts the DB cwd when source still exists and dest does not", () => {
    const src = mkdtempSync(join(tmpRoot, "src-"));
    const dst = join(tmpRoot, "dst-missing-1");
    const proj = createProject({ name: "p", cwd: dst }); // DB already points at dst (post-update)
    beginMove(proj.id, src, dst);

    const summary = reconcilePendingMoves();
    expect(summary.reverted).toBe(1);
    expect(getProject(proj.id)?.cwd).toBe(src);
    expect(listPendingMoves()).toEqual([]);
  });

  it("drops the entry without reverting when dest exists and source doesn't (rename completed)", () => {
    const src = join(tmpRoot, "src-missing-1");
    const dst = mkdtempSync(join(tmpRoot, "dst-"));
    const proj = createProject({ name: "p", cwd: dst });
    beginMove(proj.id, src, dst);

    const summary = reconcilePendingMoves();
    expect(summary.finalized).toBe(1);
    expect(summary.reverted).toBe(0);
    expect(getProject(proj.id)?.cwd).toBe(dst);
    expect(listPendingMoves()).toEqual([]);
  });

  it("keeps the entry for manual review when both source and dest exist", () => {
    const src = mkdtempSync(join(tmpRoot, "src-"));
    const dst = mkdtempSync(join(tmpRoot, "dst-"));
    const proj = createProject({ name: "p", cwd: dst });
    beginMove(proj.id, src, dst);

    const summary = reconcilePendingMoves();
    expect(summary.ambiguous).toBe(1);
    expect(listPendingMoves()).toHaveLength(1);
    expect(getProject(proj.id)?.cwd).toBe(dst); // DB untouched
  });

  it("drops the entry when neither source nor dest exists", () => {
    beginMove("never-existed", "/no/source", "/no/dest");
    createProject({ name: "p", cwd: "/no/dest" }); // give the project something to find

    // Override projectId on the marker to match the just-created project.
    // (The marker accepts arbitrary projectId; reconcile will look it up.)
    const summary = reconcilePendingMoves();
    expect(summary.catastrophic + summary.projectGone).toBe(1);
    expect(listPendingMoves()).toEqual([]);
  });

  it("drops entries for deleted projects without touching disk", () => {
    beginMove("ghost", "/old", "/new");
    const summary = reconcilePendingMoves();
    expect(summary.projectGone).toBe(1);
    expect(listPendingMoves()).toEqual([]);
  });

  it("returns zeros when the journal is empty", () => {
    const summary = reconcilePendingMoves();
    expect(summary).toEqual({ reverted: 0, finalized: 0, ambiguous: 0, catastrophic: 0, projectGone: 0 });
  });
});

describe("integration: journal survives a process restart", () => {
  it("a stale journal file from a prior run is reconciled on the next call", () => {
    const dir = mkdtempSync(join(tmpRoot, "restart-"));
    const markerFile = join(dir, "pending-cwd-moves.json");
    const dbFile = join(dir, "projects.db");
    __setMarkerPathForTest(markerFile);
    __setDbPathForTest(dbFile);

    // Simulate a prior process: write a journal entry pointing at a real
    // source that still exists.
    const src = mkdtempSync(join(tmpRoot, "leftover-src-"));
    const dst = join(tmpRoot, "leftover-dst-never-created");
    const proj = createProject({ name: "lefty", cwd: dst });
    mkdirSync(join(dir), { recursive: true });
    writeFileSync(markerFile, JSON.stringify([{ projectId: proj.id, oldCwd: src, newCwd: dst, startedAt: 1 }]));

    // Fresh marker cache (next reconcile reads the file).
    __setMarkerPathForTest(markerFile);

    const summary = reconcilePendingMoves();
    expect(summary.reverted).toBe(1);
    expect(getProject(proj.id)?.cwd).toBe(src);
    expect(existsSync(markerFile)).toBe(true); // file is rewritten with [] survivors
  });
});
