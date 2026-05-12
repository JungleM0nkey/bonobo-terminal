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

  it("deduplicates skills cached under multiple plugin-version dirs (same id wins by newest mtime)", async () => {
    // Real-world repro: the plugin marketplace cache leaves old version
    // subdirs behind on update (e.g., `sentry/1.0.0/` plus a SHA-named dir).
    // realpath-based dedup misses these because the version path differs,
    // but the (origin, namespace, name) triplet — and therefore the hashed
    // skill id — is identical. Without an id-level pass, React renders the
    // skill list with duplicate keys.
    const skills = await scanAllSources({
      personalDir: "/nonexistent",
      bonoboNativeDir: "/nonexistent",
      pluginCacheRoot: join(FIXTURES, "plugin-cache"),
    });
    const matches = skills.filter((s) => s.name === "plugin-skill" && s.pluginNamespace === "some-plugin");
    expect(matches).toHaveLength(1);
    // Keep the newest version on disk — fixture's `1.0.1/` is created after
    // `1.0.0/` and so should win on `fileMtimeMs`.
    expect(matches[0]!.dir).toContain("/1.0.1/");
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
