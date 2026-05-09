/**
 * /api/skills/* endpoints. Bearer auth handled by middleware. Spec §9.
 */

import { Hono } from "hono";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createLogger } from "../../utils/logger.js";
import {
  getSkillSubsystemAvailable,
  getSkillStore,
  getSkillQdrant,
  getSkillScanCache,
  importOneSkill,
  unimportSkill,
  rescanSources,
} from "../../services/skills/skillBootstrap.js";
import { scanSkill } from "../../services/skills/skillSanitizer.js";
import type { ImportedSkill } from "../../services/skills/skillTypes.js";

const log = createLogger("route-skills");
export const skillsRoutes = new Hono();

function unavailable() {
  return {
    error: "skill_subsystem_unavailable",
    detail: "Bootstrap failed. See server logs.",
  };
}

skillsRoutes.get("/skills", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);

  const store = getSkillStore();
  const imported = await store.listImported();
  const cache = getSkillScanCache();

  // Decorate imported entries with hasBundledScripts/bundledFileCount looked up
  // from the scan cache so the UI can disable the "allow bundled scripts" toggle
  // for skills that ship no scripts. Broken skills (dir gone, not in cache)
  // default to false — the toggle is already disabled by `broken` in that case.
  const importedEnriched = imported.map((i) => {
    const cached = cache.find((s) => s.id === i.id);
    return {
      ...i,
      hasBundledScripts: cached?.hasBundledScripts ?? false,
      bundledFileCount: cached?.bundledFileCount ?? 0,
    };
  });

  const available = cache.filter(
    (s) => !imported.find((i) => i.id === s.id),
  );
  available.sort((a, b) => b.fileMtimeMs - a.fileMtimeMs);

  const { lastViewedAt } = await store.getScanState();
  const newCount = cache.filter(
    (s) => s.fileMtimeMs > lastViewedAt && !imported.find((i) => i.id === s.id),
  ).length;

  return c.json({ imported: importedEnriched, available, newCount });
});

skillsRoutes.post("/skills/import", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);

  const body = await c.req.json().catch(() => ({}));
  const { id, confirmSuspicious } = body as { id?: string; confirmSuspicious?: boolean };
  if (typeof id !== "string") return c.json({ error: "id required" }, 400);

  const discovered = getSkillScanCache().find((s) => s.id === id);
  if (!discovered) return c.json({ error: "skill_not_found" }, 404);

  let skillBody = "";
  try {
    const raw = await readFile(discovered.skillMdPath, "utf-8");
    skillBody = raw.replace(/^---\n[\s\S]*?\n---\n?/, "");
  } catch (err) {
    return c.json({ error: "skill_unreadable", detail: String(err) }, 500);
  }

  const scripts: Array<{ path: string; bytes: Buffer }> = [];
  async function collectScripts(dir: string, rel = ""): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const abs = join(dir, e.name);
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (relPath === "SKILL.md") continue;
      if (e.isDirectory()) await collectScripts(abs, relPath);
      else if (e.isFile()) {
        try { scripts.push({ path: relPath, bytes: Buffer.from(await readFile(abs)) }); }
        catch { /* skip unreadable */ }
      }
    }
  }
  await collectScripts(discovered.dir);

  const { flags, excerpts } = scanSkill(skillBody, scripts);
  if (flags.length > 0 && !confirmSuspicious) {
    return c.json({ flags, excerpts }, 409);
  }

  try {
    const imp = await importOneSkill(discovered);
    return c.json({ ok: true, skill: imp });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("embedding_unavailable")) return c.json({ error: "embedding_unavailable" }, 503);
    if (msg.includes("vector_store_unavailable")) return c.json({ error: "vector_store_unavailable" }, 503);
    log.error(`import failed: ${msg}`);
    return c.json({ error: "import_failed", detail: msg }, 500);
  }
});

skillsRoutes.delete("/skills/import/:id", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);
  const ok = await unimportSkill(c.req.param("id"));
  if (!ok) return c.json({ error: "not_imported" }, 404);
  return c.json({ ok: true });
});

skillsRoutes.patch("/skills/import/:id", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);
  const body = (await c.req.json().catch(() => ({}))) as {
    enabled?: boolean;
    allowBundledScripts?: boolean;
    pendingReview?: boolean;
  };
  const patch: Partial<ImportedSkill> = {};
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body.allowBundledScripts === "boolean") patch.allowBundledScripts = body.allowBundledScripts;
  if (typeof body.pendingReview === "boolean") patch.pendingReview = body.pendingReview;

  let skill: ImportedSkill;
  try {
    skill = await getSkillStore().updateImported(c.req.param("id"), patch);
  } catch (err) {
    return c.json({ error: "not_imported", detail: String(err) }, 404);
  }

  // Sync mutable flags to Qdrant payload (Spec §6 Invariant 1).
  // Non-fatal: store is authoritative; the retriever's app-layer filter
  // masks any residual drift until the next upsert.
  const qdrantPayload: Record<string, boolean> = {};
  if (typeof body.enabled === "boolean") qdrantPayload.enabled = body.enabled;
  if (typeof body.pendingReview === "boolean") qdrantPayload.pendingReview = body.pendingReview;
  if (Object.keys(qdrantPayload).length > 0) {
    try {
      await getSkillQdrant().setPayload(skill.id, qdrantPayload);
    } catch (err) {
      log.warn(`qdrant payload drift id=${skill.id}: ${String(err)}`);
    }
  }

  return c.json({ ok: true, skill });
});

skillsRoutes.post("/skills/rescan", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);
  await rescanSources();
  const store = getSkillStore();
  const imported = await store.listImported();
  const cache = getSkillScanCache();

  const importedEnriched = imported.map((i) => {
    const cached = cache.find((s) => s.id === i.id);
    return {
      ...i,
      hasBundledScripts: cached?.hasBundledScripts ?? false,
      bundledFileCount: cached?.bundledFileCount ?? 0,
    };
  });

  const available = cache.filter(
    (s) => !imported.find((i) => i.id === s.id),
  );
  available.sort((a, b) => b.fileMtimeMs - a.fileMtimeMs);
  const { lastViewedAt } = await store.getScanState();
  const newCount = cache.filter(
    (s) => s.fileMtimeMs > lastViewedAt && !imported.find((i) => i.id === s.id),
  ).length;
  return c.json({ imported: importedEnriched, available, newCount });
});

skillsRoutes.post("/skills/mark-viewed", async (c) => {
  if (!getSkillSubsystemAvailable()) return c.json(unavailable(), 503);
  await getSkillStore().setLastViewedAt(Date.now());
  return c.json({ ok: true });
});
