import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { computeBundleHash } from "../../../services/skills/skillBundleHash.js";

describe("computeBundleHash", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "skill-hash-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("hashes SKILL.md only when no other files present", async () => {
    await writeFile(join(dir, "SKILL.md"), "body content");
    const a = await computeBundleHash(dir);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeBundleHash(dir)).toBe(a);
  });

  it("hash changes when SKILL.md bytes change", async () => {
    await writeFile(join(dir, "SKILL.md"), "v1");
    const a = await computeBundleHash(dir);
    await writeFile(join(dir, "SKILL.md"), "v2");
    expect(await computeBundleHash(dir)).not.toBe(a);
  });

  it("hash changes when any non-SKILL.md file is added", async () => {
    await writeFile(join(dir, "SKILL.md"), "x");
    const a = await computeBundleHash(dir);
    await mkdir(join(dir, "scripts"));
    await writeFile(join(dir, "scripts/foo.py"), "print(1)");
    expect(await computeBundleHash(dir)).not.toBe(a);
  });

  it("includes reference/asset files in the bundle hash", async () => {
    await writeFile(join(dir, "SKILL.md"), "x");
    await mkdir(join(dir, "references"));
    await writeFile(join(dir, "references/notes.md"), "v1");
    const a = await computeBundleHash(dir);
    await writeFile(join(dir, "references/notes.md"), "v2");
    expect(await computeBundleHash(dir)).not.toBe(a);
  });

  it("file ordering is deterministic (sorted by relative path)", async () => {
    await writeFile(join(dir, "SKILL.md"), "x");
    await writeFile(join(dir, "b.txt"), "b");
    await writeFile(join(dir, "a.txt"), "a");
    const a = await computeBundleHash(dir);

    await rm(join(dir, "a.txt"));
    await rm(join(dir, "b.txt"));
    await writeFile(join(dir, "a.txt"), "a");
    await writeFile(join(dir, "b.txt"), "b");
    expect(await computeBundleHash(dir)).toBe(a);
  });

  it("treats symlinks pointing outside skill dir as zero-byte entries", async () => {
    await writeFile(join(dir, "SKILL.md"), "x");
    const outsideTarget = await mkdtemp(join(tmpdir(), "outside-"));
    await writeFile(join(outsideTarget, "secret.txt"), "secret");
    await symlink(join(outsideTarget, "secret.txt"), join(dir, "link.txt"));
    const a = await computeBundleHash(dir);

    await writeFile(join(outsideTarget, "secret.txt"), "different");
    expect(await computeBundleHash(dir)).toBe(a);

    await rm(outsideTarget, { recursive: true, force: true });
  });

  it("throws when total bundle size exceeds SKILL_BUNDLE_MAX_BYTES", async () => {
    const { SKILL_BUNDLE_MAX_BYTES } = await import("../../../services/skills/skillTypes.js");
    await writeFile(join(dir, "SKILL.md"), "x");
    // Write a file that by itself exceeds the cap
    const big = Buffer.alloc(SKILL_BUNDLE_MAX_BYTES + 1, 0x42);
    await writeFile(join(dir, "big.bin"), big);
    await expect(computeBundleHash(dir)).rejects.toThrow(/exceeds SKILL_BUNDLE_MAX_BYTES/);
  });
});
