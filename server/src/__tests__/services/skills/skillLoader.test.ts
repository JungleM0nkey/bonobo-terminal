import { describe, it, expect } from "bun:test";
import { join } from "node:path";
import { scanAllSources } from "../../../services/skills/skillLoader.js";

const FIXTURES = join(import.meta.dir, "../../fixtures/skills/loader");

describe("skillLoader.scanAllSources", () => {
  it("discovers valid personal skills", async () => {
    const skills = await scanAllSources({
      personalDir: join(FIXTURES, "personal"),
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: "/nonexistent",
    });

    const good = skills.find((s) => s.name === "good-skill");
    expect(good).toBeDefined();
    expect(good!.origin).toBe("personal");
    expect(good!.description).toBe("A perfectly valid skill.");
    expect(good!.hasBundledScripts).toBe(true);
    expect(good!.bundledFileCount).toBeGreaterThan(0);
    expect(good!.frontmatter["when_to_use"]).toBe("When the user asks about good things.");
  });

  it("skips skills with invalid name", async () => {
    const skills = await scanAllSources({
      personalDir: join(FIXTURES, "personal"),
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: "/nonexistent",
    });
    expect(skills.find((s) => s.name.includes("BAD"))).toBeUndefined();
  });

  it("skips skills with missing required fields", async () => {
    const skills = await scanAllSources({
      personalDir: join(FIXTURES, "personal"),
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: "/nonexistent",
    });
    expect(skills.find((s) => s.name === "no-desc")).toBeUndefined();
  });

  it("skips skills with unparsable YAML frontmatter", async () => {
    const skills = await scanAllSources({
      personalDir: join(FIXTURES, "personal"),
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: "/nonexistent",
    });
    expect(skills.find((s) => s.name === "bad-yaml")).toBeUndefined();
  });

  it("discovers plugin-cache skills with pluginNamespace", async () => {
    const skills = await scanAllSources({
      personalDir: "/nonexistent",
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: join(FIXTURES, "plugin-cache"),
    });
    const ps = skills.find((s) => s.name === "plugin-skill");
    expect(ps).toBeDefined();
    expect(ps!.origin).toBe("plugin-cache");
    expect(ps!.pluginNamespace).toBe("some-plugin");
  });

  it("returns [] when all source paths are missing", async () => {
    const skills = await scanAllSources({
      personalDir: "/nonexistent",
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: "/nonexistent",
    });
    expect(skills).toEqual([]);
  });

  it("each discovered skill has a stable sha1 id", async () => {
    const s1 = await scanAllSources({ personalDir: join(FIXTURES, "personal"), bonoboNativeDir: "/nonexistent", pluginCacheRoot: "/nonexistent" });
    const s2 = await scanAllSources({ personalDir: join(FIXTURES, "personal"), bonoboNativeDir: "/nonexistent", pluginCacheRoot: "/nonexistent" });
    const g1 = s1.find((s) => s.name === "good-skill")!;
    const g2 = s2.find((s) => s.name === "good-skill")!;
    expect(g1.id).toBe(g2.id);
    expect(g1.id).toMatch(/^[0-9a-f]{40}$/);
  });
});
