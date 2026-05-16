import { describe, test, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerStore, type RunnerStore } from "../../../services/projectRunner/runnerStore.js";

describe("runnerStore", () => {
  let dir: string;
  let store: RunnerStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "runner-store-"));
    store = createRunnerStore(join(dir, "test.db"));
  });

  test("createConfig + listForProject + getConfig roundtrip", () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "frontend", command: "bun run dev",
      framework: "bun", preferredPort: 5173, env: { FOO: "bar" },
    });
    expect(cfg.id).toMatch(/^[0-9A-Z]{26}$/);              // ULID
    expect(cfg.createdAt).toBeGreaterThan(0);
    const list = store.listForProject("p1");
    expect(list).toHaveLength(1);
    expect(list[0].env).toEqual({ FOO: "bar" });
    expect(store.getConfig(cfg.id)?.command).toBe("bun run dev");
  });

  test("updateConfig replaces fields, bumps updatedAt", async () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "fe", command: "bun run dev", env: {},
    });
    await Bun.sleep(2);
    const updated = store.updateConfig(cfg.id, { command: "bun run dev:hot" });
    expect(updated?.command).toBe("bun run dev:hot");
    expect(updated!.updatedAt).toBeGreaterThan(cfg.updatedAt);
  });

  test("deleteConfig removes row", () => {
    const cfg = store.createConfig({ projectId: "p1", name: "fe", command: "x", env: {} });
    store.deleteConfig(cfg.id);
    expect(store.getConfig(cfg.id)).toBeNull();
  });

  // Regression: bug #4 — `JSON.stringify(undefined)` binds NULL into env_json,
  // destroying the env record. `patch.env === undefined` must preserve the
  // existing env.
  test("updateConfig with patch.env undefined preserves existing env", () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "fe", command: "x",
      env: { FOO: "bar", BAZ: "qux" },
    });
    const updated = store.updateConfig(cfg.id, { command: "y" });
    expect(updated?.env).toEqual({ FOO: "bar", BAZ: "qux" });
    // And reload from disk — earlier the merge would have null-bound env_json
    // and `rowToConfig` would throw on JSON.parse(null).
    expect(store.getConfig(cfg.id)?.env).toEqual({ FOO: "bar", BAZ: "qux" });
  });

  test("updateConfig with explicit empty env still clears it", () => {
    const cfg = store.createConfig({
      projectId: "p1", name: "fe", command: "x", env: { FOO: "bar" },
    });
    const updated = store.updateConfig(cfg.id, { env: {} });
    expect(updated?.env).toEqual({});
    expect(store.getConfig(cfg.id)?.env).toEqual({});
  });

  // Regression: bug #3 — projects.delete must cascade into the runner store.
  // The store method must drop every config for the given projectId and
  // touch nothing for siblings.
  test("deleteAllForProject removes configs for that project only", () => {
    store.createConfig({ projectId: "p1", name: "a", command: "x", env: {} });
    store.createConfig({ projectId: "p1", name: "b", command: "y", env: {} });
    store.createConfig({ projectId: "p2", name: "c", command: "z", env: {} });

    store.deleteAllForProject("p1");

    expect(store.listForProject("p1")).toHaveLength(0);
    const p2 = store.listForProject("p2");
    expect(p2).toHaveLength(1);
    expect(p2[0].name).toBe("c");
  });
});
