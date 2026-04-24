import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SkillStore } from "../../../services/skills/skillStore.js";
import type { ImportedSkill } from "../../../services/skills/skillTypes.js";

function mk(id: string): ImportedSkill {
  return {
    id,
    origin: "personal",
    name: id,
    dir: `/tmp/${id}`,
    enabled: true,
    allowBundledScripts: false,
    importedAt: Date.now(),
    bundleHash: "h",
    embeddingVersion: 1,
  };
}

describe("SkillStore", () => {
  let dir: string;
  let store: SkillStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "skill-store-"));
    store = new SkillStore(dir);
    await store.load();
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("load with no file returns empty imported + default scan state", async () => {
    expect(await store.listImported()).toEqual([]);
    expect((await store.getScanState()).lastViewedAt).toBe(0);
  });

  it("addImported + listImported round-trip + persistence", async () => {
    await store.addImported(mk("a"));
    expect(await store.listImported()).toHaveLength(1);
    const s2 = new SkillStore(dir);
    await s2.load();
    expect(await s2.listImported()).toHaveLength(1);
  });

  it("addImported is idempotent by id", async () => {
    await store.addImported(mk("a"));
    await store.addImported(mk("a"));
    expect(await store.listImported()).toHaveLength(1);
  });

  it("removeImported returns true when present, false when not", async () => {
    await store.addImported(mk("a"));
    expect(await store.removeImported("a")).toBe(true);
    expect(await store.removeImported("nope")).toBe(false);
    expect(await store.listImported()).toHaveLength(0);
  });

  it("updateImported patches fields in place", async () => {
    await store.addImported(mk("a"));
    const patched = await store.updateImported("a", { enabled: false });
    expect(patched.enabled).toBe(false);
    expect(patched.id).toBe("a");
  });

  it("setLastViewedAt persists and getScanState reads it back", async () => {
    await store.setLastViewedAt(12345);
    expect((await store.getScanState()).lastViewedAt).toBe(12345);
    const s2 = new SkillStore(dir);
    await s2.load();
    expect((await s2.getScanState()).lastViewedAt).toBe(12345);
  });

  it("concurrent addImported calls serialize (no lost writes)", async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => store.addImported(mk(`skill-${i}`))),
    );
    expect(await store.listImported()).toHaveLength(10);
  });

  it("corrupted imported-skills.json renamed to .broken.<ts> on load", async () => {
    await writeFile(join(dir, "imported-skills.json"), "{not-json");
    const s2 = new SkillStore(dir);
    await s2.load();
    expect(await s2.listImported()).toEqual([]);
    const files = await readdir(dir);
    expect(files.some((f) => f.startsWith("imported-skills.json.broken."))).toBe(true);
  });
});
