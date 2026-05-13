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
});
