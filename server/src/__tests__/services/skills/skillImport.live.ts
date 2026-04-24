/**
 * LIVE integration test. Requires melmbox Qdrant + Ollama embedding.
 * Run with: RUN_LIVE=1 bun test src/__tests__/services/skills/skillImport.live.ts
 *
 * **Why .live.ts (not .live.test.ts):**
 * Bun auto-discovers files ending in `.test.ts` / `.spec.ts`. There is no
 * testPathIgnorePatterns equivalent in bunfig.toml, so naming this
 * `*.live.test.ts` would pull it into every `bun test` run. The `.live.ts`
 * suffix is an opt-in convention; pass the file path explicitly or use
 * `bun test ./src/__tests__/services/skills/skillImport.live.ts` to run it.
 * See `server/package.json` `test:live` for the wired-up script.
 *
 * **Gating:** `describe.skip` when `RUN_LIVE` is unset — the file never
 * silently passes or fails; it is simply skipped.
 */

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

const LIVE = process.env.RUN_LIVE === "1";
const maybe = LIVE ? describe : describe.skip;

maybe("[live] skill import end-to-end", () => {
  let skillDir: string;
  let uniqueName: string;

  beforeAll(async () => {
    skillDir = await mkdtemp(join(tmpdir(), "skill-live-"));
    uniqueName = `live-test-skill-${Date.now()}`;
    await writeFile(
      join(skillDir, "SKILL.md"),
      `---
name: ${uniqueName}
description: This skill is only for integration testing postgres query optimization tasks.
---
# Live Test Skill

Demo content for semantic retrieval. Mentions postgres indexing.`,
    );
  });

  afterAll(async () => {
    await rm(skillDir, { recursive: true, force: true });
  });

  it(
    "scans → embeds → qdrant upsert → retrieves → cleans up",
    async () => {
      const { scanAllSources } = await import("../../../services/skills/skillLoader.js");
      const { SkillQdrantAdapter } = await import("../../../services/skills/skillQdrant.js");
      const { createSkillRetriever } = await import("../../../services/skills/skillRetriever.js");
      const { embedText } = await import("../../../services/knowledge/embeddingService.js");

      // scanFlatDir treats skillDir as a child of its parent; pass parent as personalDir
      const skills = await scanAllSources({
        personalDir: dirname(skillDir),
        bonoboNativeDir: "/nonexistent",
        pluginCacheRoot: "/nonexistent",
      });
      const target = skills.find((s) => s.name === uniqueName);
      expect(target).toBeDefined();

      const qdrant = new SkillQdrantAdapter();
      await qdrant.ensureCollection();

      const vec = await embedText(target!.description);
      expect(vec).not.toBeNull();
      await qdrant.upsert(target!.id, vec!, {
        origin: target!.origin,
        name: target!.name,
        description: target!.description,
        dir: target!.dir,
        skillMdPath: target!.skillMdPath,
        enabled: true,
      });

      const retriever = createSkillRetriever({
        embedMessage: (msg) => embedText(msg),
        searchByVector: (v, k) => qdrant.search(v, k),
        descriptionFor: () => target!.description,
        bodyFor: () => "body content for test",
        listImported: () => [
          {
            id: target!.id,
            origin: target!.origin,
            name: target!.name,
            dir: target!.dir,
            enabled: true,
            allowBundledScripts: false,
            importedAt: 0,
            bundleHash: "h",
            embeddingVersion: 1,
          },
        ],
        topK: 3,
      });

      const bodies = await retriever.retrieve("help me tune a postgres query with an index");
      expect(bodies.length).toBeGreaterThan(0);
      // The retriever prefixes each body with "### Skill: <name> (imported, not authoritative)"
      expect(bodies[0]).toContain(uniqueName);

      await qdrant.delete(target!.id);
    },
    60_000,
  );
});
