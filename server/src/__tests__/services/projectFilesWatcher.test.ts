/**
 * Smoke test for projectFilesWatcher — verifies pulse delivery, debouncing,
 * skip-dir filtering, and refcount-based watcher lifecycle.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  createProject,
  __setDbPathForTest,
} from "../../services/stores/projectStore.js";
import {
  subscribeProjectFiles,
  closeAllProjectFileWatchers,
} from "../../services/projectFilesWatcher.js";

let tmpRoot: string;
let projectCwd: string;
let dbPath: string;
let projectId: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "pfw-test-"));
  projectCwd = join(tmpRoot, "cwd");
  mkdirSync(projectCwd, { recursive: true });
  dbPath = join(tmpRoot, "projects.db");
  __setDbPathForTest(dbPath);
  const project = createProject({ name: "pfw-test", cwd: projectCwd });
  projectId = project.id;
});

afterEach(() => {
  closeAllProjectFileWatchers();
  __setDbPathForTest(null);
  try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

function waitFor(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("projectFilesWatcher", () => {
  it("returns null for unknown projects", () => {
    const unsub = subscribeProjectFiles("does-not-exist", () => {});
    expect(unsub).toBeNull();
  });

  it("delivers a debounced pulse on file create", async () => {
    let pulseCount = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulseCount++; });
    expect(unsub).not.toBeNull();

    writeFileSync(join(projectCwd, "a.txt"), "hello");
    await waitFor(800); // > DEBOUNCE_MS (500)
    expect(pulseCount).toBe(1);
    unsub?.();
  });

  it("coalesces a burst of writes into a single pulse", async () => {
    let pulseCount = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulseCount++; });

    for (let i = 0; i < 10; i++) {
      writeFileSync(join(projectCwd, `f${i}.txt`), String(i));
    }
    await waitFor(800);
    expect(pulseCount).toBe(1);
    unsub?.();
  });

  it("ignores writes under skip-list dirs", async () => {
    let pulseCount = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulseCount++; });

    mkdirSync(join(projectCwd, "node_modules"), { recursive: true });
    await waitFor(200);
    pulseCount = 0; // reset — the mkdir itself may have pulsed before filter applied

    writeFileSync(join(projectCwd, "node_modules", "pkg.json"), "{}");
    await waitFor(800);
    expect(pulseCount).toBe(0);

    // Sanity: a non-skipped write still pulses.
    writeFileSync(join(projectCwd, "keep.txt"), "x");
    await waitFor(800);
    expect(pulseCount).toBe(1);
    unsub?.();
  });

  it("supports multiple subscribers sharing one watcher", async () => {
    let a = 0;
    let b = 0;
    const unsubA = subscribeProjectFiles(projectId, () => { a++; });
    const unsubB = subscribeProjectFiles(projectId, () => { b++; });

    writeFileSync(join(projectCwd, "shared.txt"), "x");
    await waitFor(800);
    expect(a).toBe(1);
    expect(b).toBe(1);

    unsubA?.();
    unsubB?.();
  });

  it("does not open watches inside skipped directory subtrees (FD-leak regression)", async () => {
    // Regression: previously `watch(cwd, { recursive: true })` walked the
    // full tree at startup and opened one inotify FD per subdirectory,
    // including everything under node_modules. With ~30 fake package dirs
    // here the old code would open 30+ handles; the fixed walker opens
    // just one (for cwd itself, since the children are all skipped).
    const nm = join(projectCwd, "node_modules");
    mkdirSync(nm, { recursive: true });
    for (let i = 0; i < 30; i++) {
      mkdirSync(join(nm, `pkg-${i}`, "lib", "deep"), { recursive: true });
    }
    // Also a legit subdir that SHOULD get watched.
    mkdirSync(join(projectCwd, "src", "components"), { recursive: true });

    let pulses = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulses++; });
    expect(unsub).not.toBeNull();

    // Writes deep inside node_modules must not pulse — proves no watcher
    // was attached down there.
    pulses = 0;
    writeFileSync(join(nm, "pkg-5", "lib", "deep", "x.js"), "x");
    await waitFor(800);
    expect(pulses).toBe(0);

    // Writes under a legit nested dir still pulse — proves the descent
    // worked for non-skipped paths.
    writeFileSync(join(projectCwd, "src", "components", "Btn.tsx"), "x");
    await waitFor(800);
    expect(pulses).toBe(1);

    unsub?.();
  });

  it("lazily watches directories created after startup", async () => {
    let pulses = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulses++; });

    mkdirSync(join(projectCwd, "fresh"), { recursive: true });
    await waitFor(200);
    pulses = 0;

    // A write inside the newly-created dir must still pulse — proves the
    // lazy-attach on `rename` events worked.
    writeFileSync(join(projectCwd, "fresh", "f.txt"), "x");
    await waitFor(800);
    expect(pulses).toBe(1);
    unsub?.();
  });

  it("stops delivering after unsubscribe", async () => {
    let pulses = 0;
    const unsub = subscribeProjectFiles(projectId, () => { pulses++; });
    unsub?.();

    writeFileSync(join(projectCwd, "after.txt"), "x");
    await waitFor(800);
    expect(pulses).toBe(0);
  });
});
