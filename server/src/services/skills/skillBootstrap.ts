/**
 * Skill subsystem bootstrap. Wraps all boot steps in a top-level try/catch so
 * any failure degrades to skillSubsystemAvailable=false without killing the
 * chat server. Spec §10 subsystem isolation.
 */

import { join } from "node:path";
import { readFile, stat } from "node:fs/promises";
import { createLogger } from "../../utils/logger.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { embedText } from "../knowledge/embeddingService.js";
import { SkillStore } from "./skillStore.js";
import { scanAllSources } from "./skillLoader.js";
import { SkillQdrantAdapter } from "./skillQdrant.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { computeBundleHash } from "./skillBundleHash.js";
import { createSkillRetriever, type SkillRetriever } from "./skillRetriever.js";
import type { DiscoveredSkill, ImportedSkill } from "./skillTypes.js";
import { CURRENT_EMBEDDING_VERSION } from "./skillTypes.js";

const log = createLogger("skill-bootstrap");

let available = false;
let store: SkillStore | null = null;
let qdrant: SkillQdrantAdapter | null = null;
let embedBreaker: CircuitBreaker | null = null;
let qdrantBreaker: CircuitBreaker | null = null;
let scanCache: DiscoveredSkill[] = [];
let retriever: SkillRetriever | null = null;
let cachedImportedList: ImportedSkill[] = [];
const descriptionCache = new Map<string, string>();
const bodyCache = new Map<string, { mtime: number; body: string }>();

export function getSkillSubsystemAvailable(): boolean { return available; }
export function getSkillStore(): SkillStore {
  if (!store) throw new Error("skill subsystem not initialized");
  return store;
}
export function getSkillQdrant(): SkillQdrantAdapter {
  if (!qdrant) throw new Error("skill subsystem not initialized");
  return qdrant;
}
export function getSkillScanCache(): DiscoveredSkill[] { return scanCache; }
export function getSkillRetriever(): SkillRetriever {
  if (!retriever) throw new Error("skill subsystem not initialized");
  return retriever;
}
export function setSkillScanCache(list: DiscoveredSkill[]): void {
  scanCache = list;
  descriptionCache.clear();
  for (const s of list) descriptionCache.set(s.id, s.description);
}

async function readBodyCached(skillMdPath: string): Promise<string> {
  const st = await stat(skillMdPath);
  const cached = bodyCache.get(skillMdPath);
  if (cached && cached.mtime === st.mtimeMs) return cached.body;
  const raw = await readFile(skillMdPath, "utf-8");
  const stripped = raw.replace(/^---\n[\s\S]*?\n---\n?/, "");
  bodyCache.set(skillMdPath, { mtime: st.mtimeMs, body: stripped });
  return stripped;
}

async function refreshImportedListCache(): Promise<void> {
  if (!store) return;
  cachedImportedList = await store.listImported();
}

export async function initSkillSubsystem(): Promise<void> {
  try {
    store = new SkillStore(SERVER_DATA_DIR);
    await store.load();

    qdrant = new SkillQdrantAdapter();
    try { await qdrant.ensureCollection(); }
    catch (err) { log.warn(`Qdrant collection setup failed (will retry lazily): ${String(err)}`); }

    embedBreaker = new CircuitBreaker("embedding");
    qdrantBreaker = new CircuitBreaker("qdrant");

    scanCache = await scanAllSources();
    for (const s of scanCache) descriptionCache.set(s.id, s.description);
    log.info(`scanned ${scanCache.length} discoverable skills across origins`);

    // Reconcile imported: drift + broken
    const imported = await store.listImported();
    const scanById = new Map(scanCache.map((s) => [s.id, s]));
    for (const imp of imported) {
      const disc = scanById.get(imp.id);
      if (!disc) {
        if (!imp.broken) {
          await store.updateImported(imp.id, { broken: true });
          log.warn(`skill "${imp.name}" marked broken (dir not found)`);
        }
        continue;
      }
      const newHash = await computeBundleHash(disc.dir).catch(() => "");
      if (newHash && newHash !== imp.bundleHash && !imp.pendingReview) {
        await store.updateImported(imp.id, { pendingReview: true });
        log.warn(`skill "${imp.name}" drift detected — marked pendingReview`);
      }
    }

    // Orphan reaper
    try {
      const points = await qdrant.listAllIds();
      const importedIds = new Set((await store.listImported()).map((i) => i.id));
      const orphans = points.filter((id) => !importedIds.has(id));
      for (const id of orphans) await qdrant.delete(id).catch(() => {});
      if (orphans.length > 0) log.info(`reaped ${orphans.length} orphan Qdrant skill points`);
    } catch (err) {
      log.warn(`orphan reaper failed (non-fatal): ${String(err)}`);
    }

    // First-run auto-import of personal dir (non-blocking)
    if (imported.length === 0) {
      const personalSkills = scanCache.filter((s) => s.origin === "personal");
      if (personalSkills.length > 0) {
        log.info(`first-run auto-import: ${personalSkills.length} personal skills`);
        queueMicrotask(async () => {
          for (const skill of personalSkills) {
            try { await importOneSkill(skill); }
            catch (err) { log.warn(`first-run import of "${skill.name}" failed: ${String(err)}`); }
          }
        });
      }
    }

    retriever = createSkillRetriever({
      embedMessage: (msg) => embedBreaker!.call(
        () => embedText(msg),
        () => null,
      ),
      searchByVector: (vec, topK) => qdrantBreaker!.call(
        () => qdrant!.search(vec, topK),
        () => [],
      ),
      descriptionFor: (id) => descriptionCache.get(id) ?? "",
      bodyFor: async (id) => {
        const imp = await store!.getImported(id);
        if (!imp) return "";
        try { return await readBodyCached(join(imp.dir, "SKILL.md")); }
        catch { return ""; }
      },
      listImported: () => cachedImportedList,
      topK: 3,
    });

    await refreshImportedListCache();
    available = true;
    log.info("skill subsystem ready");
  } catch (err) {
    log.error(`bootstrap failed (subsystem disabled): ${String(err)}`);
    available = false;
  }
}

export async function importOneSkill(skill: DiscoveredSkill): Promise<ImportedSkill> {
  if (!store || !qdrant) throw new Error("subsystem unavailable");
  const bundleHash = await computeBundleHash(skill.dir);
  const imp: ImportedSkill = {
    id: skill.id,
    origin: skill.origin,
    pluginNamespace: skill.pluginNamespace,
    name: skill.name,
    dir: skill.dir,
    enabled: true,
    allowBundledScripts: false,
    importedAt: Date.now(),
    bundleHash,
    embeddingVersion: CURRENT_EMBEDDING_VERSION,
  };
  const vec = await embedBreaker!.call(
    () => embedText(skill.description),
    () => null,
  );
  if (!vec) throw new Error("embedding_unavailable");

  await qdrantBreaker!.call(
    () => qdrant!.upsert(skill.id, vec, {
      origin: skill.origin,
      pluginNamespace: skill.pluginNamespace,
      name: skill.name,
      description: skill.description,
      dir: skill.dir,
      skillMdPath: skill.skillMdPath,
      enabled: true,
    }),
    () => { throw new Error("vector_store_unavailable"); },
  );

  await store.addImported(imp);
  await refreshImportedListCache();
  return imp;
}

export async function unimportSkill(id: string): Promise<boolean> {
  if (!store || !qdrant) throw new Error("subsystem unavailable");
  try { await qdrant.delete(id); }
  catch (err) { log.warn(`qdrant delete failed (harmless orphan): ${String(err)}`); }
  const removed = await store.removeImported(id);
  await refreshImportedListCache();
  return removed;
}

export async function rescanSources(): Promise<DiscoveredSkill[]> {
  scanCache = await scanAllSources();
  descriptionCache.clear();
  for (const s of scanCache) descriptionCache.set(s.id, s.description);

  if (store) {
    const imported = await store.listImported();
    const scanById = new Map(scanCache.map((s) => [s.id, s]));
    for (const imp of imported) {
      const disc = scanById.get(imp.id);
      if (!disc) {
        if (!imp.broken) await store.updateImported(imp.id, { broken: true });
        continue;
      }
      if (imp.broken) await store.updateImported(imp.id, { broken: false });
      const newHash = await computeBundleHash(disc.dir).catch(() => "");
      if (newHash && newHash !== imp.bundleHash && !imp.pendingReview) {
        await store.updateImported(imp.id, { pendingReview: true });
      }
    }
    await refreshImportedListCache();
  }
  return scanCache;
}
