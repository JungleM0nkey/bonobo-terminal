/**
 * Skill subsystem bootstrap. Wraps all boot steps in a top-level try/catch so
 * any failure degrades to skillSubsystemAvailable=false without killing the
 * chat server. Spec §10 subsystem isolation.
 */

import { join } from "node:path";
import { readFile, readdir, stat } from "node:fs/promises";
import { createLogger } from "../../utils/logger.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { embedText, embedTexts } from "../knowledge/embeddingService.js";
import { scanSkill } from "./skillSanitizer.js";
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

/**
 * Read and cache the stripped body of a SKILL.md file.
 * On mtime change (or first access), recomputes the bundle hash and compares
 * it against imp.bundleHash. On mismatch the skill is marked pendingReview and
 * "" is returned so the retriever omits it from the prompt. Spec §8.2.
 *
 * @internal exported for unit tests only
 */
export async function readBodyCached(
  skillMdPath: string,
  imp: Pick<ImportedSkill, "id" | "dir" | "bundleHash">,
): Promise<string> {
  let currentMtime: number;
  try {
    const st = await stat(skillMdPath);
    currentMtime = st.mtimeMs;
  } catch (err) {
    // SKILL.md (or its dir) disappeared while the server was running.
    log.warn(`skill-drift id=${imp.id} stat-failed: ${String(err)}`);
    await _markPendingReview(imp.id);
    return "";
  }

  const cached = bodyCache.get(skillMdPath);
  if (cached && cached.mtime === currentMtime) return cached.body;

  // mtime changed (or cold cache) — re-read + drift-check before returning.
  let raw: string;
  try {
    raw = await readFile(skillMdPath, "utf-8");
  } catch (err) {
    log.warn(`skill-drift id=${imp.id} read-failed: ${String(err)}`);
    await _markPendingReview(imp.id);
    return "";
  }

  const stripped = raw.replace(/^---\n[\s\S]*?\n---\n?/, "");

  // Bundle hash check — only runs when mtime changed, so cost is near zero in steady state.
  let currentHash: string;
  try {
    currentHash = await computeBundleHash(imp.dir);
  } catch (err) {
    log.warn(`skill-drift id=${imp.id} hash-error: ${String(err)}`);
    await _markPendingReview(imp.id);
    return "";
  }

  if (currentHash !== imp.bundleHash) {
    const oldShort = imp.bundleHash.slice(0, 8);
    const newShort = currentHash.slice(0, 8);
    log.warn(`skill-drift id=${imp.id} expected=${oldShort} actual=${newShort}`);
    await _markPendingReview(imp.id);
    return "";
  }

  bodyCache.set(skillMdPath, { mtime: currentMtime, body: stripped });
  return stripped;
}

async function _markPendingReview(id: string): Promise<void> {
  if (!store) return;
  try {
    await store.updateImported(id, { pendingReview: true });
    await refreshImportedListCache();
  } catch (err) {
    log.warn(`skill-drift mark-pending id=${id} failed: ${String(err)}`);
  }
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

    // M2b bootstrap reconcile: sync enabled/pendingReview/broken flags from store → Qdrant.
    // Runs once per server start; cheap because the payload is tiny.
    try {
      const qdrantRef = qdrant; // narrow away null for async callbacks below
      const importedForSync = await store.listImported();
      await Promise.all(importedForSync.map(async (imp) => {
        try {
          await qdrantRef.setPayload(imp.id, {
            enabled: imp.enabled,
            ...(imp.pendingReview !== undefined ? { pendingReview: imp.pendingReview } : {}),
          });
        } catch (err) {
          log.warn(`qdrant payload sync failed id=${imp.id} (non-fatal): ${String(err)}`);
        }
      }));
      if (importedForSync.length > 0) {
        log.debug(`reconciled Qdrant payload for ${importedForSync.length} imported skills`);
      }
    } catch (err) {
      log.warn(`bootstrap Qdrant payload reconcile failed (non-fatal): ${String(err)}`);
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

    // First-run auto-import of personal dir (non-blocking).
    // Uses the batched path: single embedTexts() + single qdrant.batchUpsert().
    // This ensures the retriever sees all personal skills atomically once the
    // batch completes, rather than partially after each serial round-trip.
    if (imported.length === 0) {
      const personalSkills = scanCache.filter((s) => s.origin === "personal");
      if (personalSkills.length > 0) {
        log.info(`first-run auto-import: ${personalSkills.length} personal skills (batch)`);
        queueMicrotask(async () => {
          try { await firstRunBatchImport(personalSkills); }
          catch (err) { log.warn(`first-run batch import failed: ${String(err)}`); }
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
        return readBodyCached(join(imp.dir, "SKILL.md"), imp).catch(() => "");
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

// ---------------------------------------------------------------------------
// Shared sub-logic used by both importOneSkill and firstRunBatchImport
// ---------------------------------------------------------------------------

interface PreparedSkill {
  skill: DiscoveredSkill;
  bundleHash: string;
  body: string;
  scripts: Array<{ path: string; bytes: Buffer }>;
  pendingReview: boolean;
  /** true when a hard budget (pi:oversized) flag fired — skip this skill entirely */
  oversized: boolean;
}

/**
 * Read a skill's SKILL.md body, strip frontmatter, collect bundled script bytes,
 * compute the bundle hash, and run the adversarial content scanner.
 *
 * Extracted so importOneSkill and firstRunBatchImport share identical
 * sanitizer + budget-check logic without duplication. @internal
 */
async function _prepareOneSkill(skill: DiscoveredSkill): Promise<PreparedSkill> {
  const bundleHash = await computeBundleHash(skill.dir);

  // Read + strip frontmatter
  let body = "";
  try {
    const raw = await readFile(skill.skillMdPath, "utf-8");
    body = raw.replace(/^---\n[\s\S]*?\n---\n?/, "");
  } catch {
    // unreadable — sanitizer will see empty body (safe)
  }

  // Collect bundled script bytes for the sanitizer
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
        catch { /* skip unreadable bundled files */ }
      }
    }
  }
  await collectScripts(skill.dir);

  const { flags } = scanSkill(body, scripts);
  const oversized = flags.includes("pi:oversized");
  // Any flag (including oversized) sets pendingReview so the user can review before use.
  // Oversized skills are additionally excluded from the batch embed/upsert step.
  const pendingReview = flags.length > 0;

  return { skill, bundleHash, body, scripts, pendingReview, oversized };
}

/** Injectable deps for firstRunBatchImport — used by unit tests to avoid mock.module. */
export interface FirstRunBatchDeps {
  /** Batch embedding function. Defaults to the module-level embedTexts import. */
  embedTextsBatch: (texts: string[]) => Promise<(number[] | null)[]>;
  /** Qdrant batch upsert. Defaults to the module-level qdrant instance. */
  batchUpsert: (points: Parameters<SkillQdrantAdapter["batchUpsert"]>[0]) => Promise<void>;
  /** Store instance. Defaults to the module-level store. */
  skillStore: SkillStore;
}

/**
 * Batch first-run auto-import of personal skills. Replaces the serial
 * `for … await importOneSkill` loop with:
 *   1. Parallel prepare (hash + read + sanitize)
 *   2. Single embedTexts() batch call
 *   3. Single qdrant.batchUpsert() call
 *   4. Parallel store.addImported() calls (mutex inside store serializes disk writes)
 *   5. Single refreshImportedListCache()
 *
 * Failure modes:
 * - If embedTexts() fails entirely, no store writes happen (clean abort).
 * - If batchUpsert() fails, no store writes happen (clean abort).
 * - If individual store writes fail (extremely rare — mutex guards each), we may
 *   have Qdrant points without matching store entries. The orphan reaper at next
 *   server boot cleans those up automatically.
 *
 * Oversized skills (pi:oversized flag) are silently skipped — matching the
 * HTTP 409 behaviour in the route handler (POST /skills/import).
 *
 * @param _deps Optional dep overrides. @internal — for unit tests only.
 */
export async function firstRunBatchImport(
  personalSkills: DiscoveredSkill[],
  _deps?: Partial<FirstRunBatchDeps>,
): Promise<void> {
  if (personalSkills.length === 0) return;

  // When all three injectable deps are supplied (unit-test path), skip the module-level
  // subsystem guard — the caller has provided everything needed.
  const fullyInjected = !!(_deps?.embedTextsBatch && _deps?.batchUpsert && _deps?.skillStore);
  if (!fullyInjected && (!store || !qdrant || !embedBreaker || !qdrantBreaker)) {
    throw new Error("subsystem unavailable");
  }

  const embedTextsFn = _deps?.embedTextsBatch ?? ((texts) => embedBreaker!.call(
    () => embedTexts(texts),
    () => null,
  ).then((r) => r ?? texts.map(() => null)));
  const batchUpsertFn = _deps?.batchUpsert ?? ((points) => qdrantBreaker!.call(
    () => qdrant!.batchUpsert(points),
    () => { throw new Error("vector_store_unavailable"); },
  ));
  const storeFn = _deps?.skillStore ?? store!;

  // Step 1: prepare all skills in parallel (hash + read + sanitize)
  const prepared = await Promise.all(personalSkills.map(_prepareOneSkill));

  // Step 2: filter out oversized skills
  const eligible = prepared.filter((p) => !p.oversized);
  if (eligible.length === 0) {
    log.warn("first-run: all personal skills were oversized — skipping batch import");
    return;
  }
  if (eligible.length < prepared.length) {
    log.warn(`first-run: skipped ${prepared.length - eligible.length} oversized skill(s)`);
  }

  // Step 3: batch embed descriptions — single Ollama round-trip
  const texts = eligible.map((p) => p.skill.description);
  const vectors = await embedTextsFn(texts);
  if (!vectors) throw new Error("embedding_unavailable");

  // Step 4: build Qdrant points, skipping any skill whose embedding returned null
  const qdrantPoints: Array<{ id: string; vector: number[]; payload: Parameters<SkillQdrantAdapter["batchUpsert"]>[0][number]["payload"] }> = [];
  const toStore: Array<{ prepared: PreparedSkill; vector: number[] }> = [];
  for (let i = 0; i < eligible.length; i++) {
    const vec = vectors[i];
    if (!vec) {
      log.warn(`first-run: embedding null for "${eligible[i].skill.name}" — skipping`);
      continue;
    }
    const { skill, pendingReview } = eligible[i];
    qdrantPoints.push({
      id: skill.id,
      vector: vec,
      payload: {
        id: skill.id,
        origin: skill.origin,
        pluginNamespace: skill.pluginNamespace,
        name: skill.name,
        description: skill.description,
        dir: skill.dir,
        skillMdPath: skill.skillMdPath,
        enabled: true,
        ...(pendingReview ? { pendingReview: true } : {}),
      },
    });
    toStore.push({ prepared: eligible[i], vector: vec });
  }

  if (qdrantPoints.length === 0) {
    log.warn("first-run: no valid embeddings produced — batch import aborted");
    return;
  }

  // Step 5: single Qdrant batch upsert — all points or none
  await batchUpsertFn(qdrantPoints);

  // Step 6: persist to store — Promise.all is safe because the mutex inside
  // SkillStore serializes each individual disk write
  const now = Date.now();
  await Promise.all(toStore.map(async ({ prepared: { skill, bundleHash, pendingReview } }) => {
    const imp: ImportedSkill = {
      id: skill.id,
      origin: skill.origin,
      pluginNamespace: skill.pluginNamespace,
      name: skill.name,
      dir: skill.dir,
      enabled: true,
      allowBundledScripts: false,
      importedAt: now,
      bundleHash,
      embeddingVersion: CURRENT_EMBEDDING_VERSION,
      ...(pendingReview ? { pendingReview: true } : {}),
    };
    try { await storeFn.addImported(imp); }
    catch (err) { log.warn(`first-run store write failed id=${skill.id}: ${String(err)}`); }
  }));

  // Step 7: refresh the cached imported list once for all writes
  await refreshImportedListCache();
  log.info(`first-run batch import complete: ${toStore.length} skills`);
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
