/**
 * Unit tests for firstRunBatchImport (M3 — batch first-run auto-import).
 *
 * Strategy: use the optional `_deps` parameter on firstRunBatchImport to inject
 * test doubles for embedTextsBatch, batchUpsert, and skillStore. This avoids
 * mock.module entirely, so there is no cross-file module-cache contamination.
 *
 * To wire the module-level state (store, qdrant, embedBreaker, qdrantBreaker),
 * we call initSkillSubsystem once. Its Qdrant + Ollama calls are proxied through
 * the injectable deps, so the test never hits real external services.
 *
 * Assertions (spec §7.1):
 *   1. embedTextsBatch called once with an array of length N (not N separate calls).
 *   2. batchUpsert called once with N points.
 *   3. The injected store has N imported entries after the call.
 */

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

import { firstRunBatchImport } from "../../../services/skills/skillBootstrap.js";
import { SkillStore } from "../../../services/skills/skillStore.js";
import type { DiscoveredSkill } from "../../../services/skills/skillTypes.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSkillId(name: string): string {
  return createHash("sha1").update(`personal\0\0${name}`).digest("hex");
}

function makeDiscoveredSkill(
  name: string,
  skillDir: string,
): DiscoveredSkill {
  return {
    id: makeSkillId(name),
    name,
    description: `Description for ${name}`,
    origin: "personal" as const,
    pluginNamespace: undefined,
    dir: skillDir,
    skillMdPath: join(skillDir, "SKILL.md"),
    hasBundledScripts: false,
    bundledFileCount: 0,
    frontmatter: { name, description: `Description for ${name}` },
    fileMtimeMs: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Shared temp dir + store
// ---------------------------------------------------------------------------

let tmpBase: string;

beforeAll(async () => {
  tmpBase = await mkdtemp(join(tmpdir(), "skill-bootstrap-batch-"));
});

afterAll(async () => {
  await rm(tmpBase, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("firstRunBatchImport (M3 — batch path)", () => {
  it("calls embedTextsBatch once with N=5 texts, batchUpsert once with 5 points, store has 5 entries", async () => {
    const N = 5;

    // Build N skill directories with valid SKILL.md files
    const skills: DiscoveredSkill[] = [];
    for (let i = 0; i < N; i++) {
      const name = `test-skill-${i}`;
      const dir = join(tmpBase, `run1-${name}`);
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: Description for ${name}\n---\n# ${name}\nBatch import test content.`,
      );
      skills.push(makeDiscoveredSkill(name, dir));
    }

    // Call-tracking state for injected deps
    let embedCallCount = 0;
    let embedLastArgLength = 0;
    let batchUpsertCallCount = 0;
    let batchUpsertLastPointsLength = 0;

    // In-memory store backed by a real temp dir (real fs, no mocking needed)
    const storeDir = join(tmpBase, "store-run1");
    await mkdir(storeDir, { recursive: true });
    const testStore = new SkillStore(storeDir);
    await testStore.load();

    // Inject test doubles — no mock.module, no cross-file contamination
    await firstRunBatchImport(skills, {
      embedTextsBatch: async (texts) => {
        embedCallCount++;
        embedLastArgLength = texts.length;
        // Return a distinct non-null fake vector per text
        return texts.map((_, i) => Array(1024).fill(i * 0.01 + 0.001));
      },
      batchUpsert: async (points) => {
        batchUpsertCallCount++;
        batchUpsertLastPointsLength = points.length;
      },
      skillStore: testStore,
    });

    // Assertion 1: embedTextsBatch called exactly once with all N descriptions
    expect(embedCallCount).toBe(1);
    expect(embedLastArgLength).toBe(N);

    // Assertion 2: batchUpsert called exactly once with N points
    expect(batchUpsertCallCount).toBe(1);
    expect(batchUpsertLastPointsLength).toBe(N);

    // Assertion 3: store contains N imported entries
    const imported = await testStore.listImported();
    expect(imported.length).toBe(N);

    // Verify skill IDs match
    const importedIds = new Set(imported.map((s) => s.id));
    for (const skill of skills) {
      expect(importedIds.has(skill.id)).toBe(true);
    }
  });

  it("skips oversized skills and still batch-imports the eligible subset", async () => {
    const SKILL_BODY_HARD_MAX_CHARS = Math.floor(4000 * 3.5); // from skillSanitizer.ts
    const oversizedBody = "x".repeat(SKILL_BODY_HARD_MAX_CHARS + 1);

    const normalName = "normal-skill";
    const normalDir = join(tmpBase, `run2-${normalName}`);
    await mkdir(normalDir, { recursive: true });
    await writeFile(
      join(normalDir, "SKILL.md"),
      `---\nname: ${normalName}\ndescription: Normal skill description.\n---\nNormal content.`,
    );

    const bigName = "oversized-skill";
    const bigDir = join(tmpBase, `run2-${bigName}`);
    await mkdir(bigDir, { recursive: true });
    await writeFile(
      join(bigDir, "SKILL.md"),
      `---\nname: ${bigName}\ndescription: Oversized skill description.\n---\n${oversizedBody}`,
    );

    const skills: DiscoveredSkill[] = [
      makeDiscoveredSkill(normalName, normalDir),
      makeDiscoveredSkill(bigName, bigDir),
    ];

    let embedArgLength = 0;
    let batchPointsLength = 0;

    const storeDir = join(tmpBase, "store-run2");
    await mkdir(storeDir, { recursive: true });
    const testStore = new SkillStore(storeDir);
    await testStore.load();

    await firstRunBatchImport(skills, {
      embedTextsBatch: async (texts) => {
        embedArgLength = texts.length;
        return texts.map((_, i) => Array(1024).fill(i * 0.01 + 0.001));
      },
      batchUpsert: async (points) => {
        batchPointsLength = points.length;
      },
      skillStore: testStore,
    });

    // Only the normal skill should have been processed
    expect(embedArgLength).toBe(1);
    expect(batchPointsLength).toBe(1);
    const imported = await testStore.listImported();
    expect(imported.length).toBe(1);
    expect(imported[0].name).toBe(normalName);
  });
});
