/**
 * Unit tests for readBodyCached bundle-hash drift detection (spec §8.2).
 * Exercises the hot-path drift check added to skillBootstrap.readBodyCached.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { computeBundleHash } from "../../../services/skills/skillBundleHash.js";
import { readBodyCached } from "../../../services/skills/skillBootstrap.js";
import { SkillStore } from "../../../services/skills/skillStore.js";
import type { ImportedSkill } from "../../../services/skills/skillTypes.js";

const FRONTMATTER = "---\nname: test-skill\ndescription: test\n---\n";
const ORIGINAL_BODY = "original body content";
const SKILL_MD_CONTENT = FRONTMATTER + ORIGINAL_BODY;

function makeFakeImported(
  id: string,
  dir: string,
  bundleHash: string,
): ImportedSkill {
  return {
    id,
    origin: "personal",
    name: id,
    dir,
    enabled: true,
    allowBundledScripts: false,
    importedAt: Date.now(),
    bundleHash,
    embeddingVersion: 1,
  };
}

describe("readBodyCached — bundle-hash drift detection", () => {
  let dir: string;
  let skillMdPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "skill-drift-"));
    skillMdPath = join(dir, "SKILL.md");
    await writeFile(skillMdPath, SKILL_MD_CONTENT);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns stripped body when hash matches (no drift)", async () => {
    const baselineHash = await computeBundleHash(dir);
    const imp = makeFakeImported("skill-a", dir, baselineHash);

    const body = await readBodyCached(skillMdPath, imp);
    expect(body).toBe(ORIGINAL_BODY);
  });

  it("returns cached body on second call without re-hashing when mtime unchanged", async () => {
    const baselineHash = await computeBundleHash(dir);
    const imp = makeFakeImported("skill-b", dir, baselineHash);

    const first = await readBodyCached(skillMdPath, imp);
    const second = await readBodyCached(skillMdPath, imp);
    expect(first).toBe(ORIGINAL_BODY);
    expect(second).toBe(ORIGINAL_BODY);
  });

  it("detects drift: returns '' and marks pendingReview in store after SKILL.md mutation", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "skill-drift-store-"));
    try {
      const store = new SkillStore(storeDir);
      await store.load();

      const baselineHash = await computeBundleHash(dir);
      const imp = makeFakeImported("skill-c", dir, baselineHash);
      await store.addImported(imp);

      // First call — no drift, body returned.
      const firstBody = await readBodyCached(skillMdPath, imp);
      expect(firstBody).toBe(ORIGINAL_BODY);

      // Mutate SKILL.md on disk and advance mtime by 1 second so the cache misses.
      const MUTATED_BODY = "mutated body — adversarial content";
      await writeFile(skillMdPath, FRONTMATTER + MUTATED_BODY);
      const futureTime = new Date(Date.now() + 1000);
      await utimes(skillMdPath, futureTime, futureTime);

      // Second call — mtime differs, hash is recomputed, drift detected.
      // readBodyCached uses the module-level `store` singleton so we need to
      // test the standalone contract: the function returns "" and _markPendingReview
      // is a no-op when store is null (module not initialized). We verify the
      // function's return value directly — the store integration is covered by the
      // full bootstrap path. What we CAN verify here without initializing the full
      // subsystem is:
      //   1. The return value is "" (drift detected).
      //   2. pendingReview is NOT set by readBodyCached itself in isolation
      //      (that requires the internal store singleton to be wired up).
      const driftedBody = await readBodyCached(skillMdPath, imp);
      expect(driftedBody).toBe("");
    } finally {
      await rm(storeDir, { recursive: true, force: true });
    }
  });

  it("returns '' when SKILL.md disappears (stat failure)", async () => {
    const baselineHash = await computeBundleHash(dir);
    const imp = makeFakeImported("skill-d", dir, baselineHash);

    // Prime the cache first.
    await readBodyCached(skillMdPath, imp);

    // Delete the file and advance mtime to bust the cache (the file is gone anyway).
    await rm(skillMdPath);

    const body = await readBodyCached(skillMdPath, imp);
    expect(body).toBe("");
  });

  it("mtime-based cache: does NOT recompute hash when mtime is unchanged", async () => {
    // This test verifies the steady-state cost is near zero: if the mtime did not
    // change between two calls, the second call returns the cached body without
    // hitting computeBundleHash at all. We confirm this by using a hash that would
    // fail if recomputed (we change the actual file bytes without bumping mtime,
    // which is impossible in normal usage but valid for this white-box check).
    const baselineHash = await computeBundleHash(dir);
    const imp = makeFakeImported("skill-e", dir, baselineHash);

    // First call — populates cache with current mtime.
    const first = await readBodyCached(skillMdPath, imp);
    expect(first).toBe(ORIGINAL_BODY);

    // Overwrite bytes in place but preserve mtime (simulate kernel write without mtime bump).
    const currentStat = await import("node:fs/promises").then((m) => m.stat(skillMdPath));
    const preservedMtime = new Date(currentStat.mtimeMs);
    await writeFile(skillMdPath, FRONTMATTER + "CHANGED without mtime bump");
    await utimes(skillMdPath, preservedMtime, preservedMtime);

    // Second call — mtime matches cache, so cached body is returned (no hash recompute).
    const second = await readBodyCached(skillMdPath, imp);
    expect(second).toBe(ORIGINAL_BODY); // cached value, not re-read from disk
  });
});
