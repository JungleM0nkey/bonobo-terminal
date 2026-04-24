/**
 * Turn-time skill retrieval. Injected deps for testability. Spec §7.3.
 *
 * 1. Embed user message, Qdrant cosine search → top-K ranked ids
 * 2. Keyword fallback: substring match of message vs cached descriptions
 * 3. Merge + dedupe; filter to enabled + !broken + !pendingReview
 * 4. Read body via bodyFor(), prefix with "### Skill: <name> (imported, not authoritative)"
 * 5. Return bodies in rank order (caller enforces budget)
 */

import { createLogger } from "../../utils/logger.js";
import type { ImportedSkill } from "./skillTypes.js";

const log = createLogger("skill-retriever");

export interface SearchHit { id: string; score: number; }

export interface SkillRetrieverDeps {
  embedMessage: (msg: string) => Promise<number[] | null>;
  searchByVector: (vec: number[], topK: number) => Promise<SearchHit[]>;
  descriptionFor: (id: string) => string;
  bodyFor: (id: string) => string | Promise<string>;
  listImported: () => ImportedSkill[];
  topK?: number;
}

export interface SkillRetriever {
  retrieve(message: string): Promise<string[]>;
}

function keywordsOf(msg: string): string[] {
  return msg.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 3);
}

function keywordMatchIds(msg: string, imported: ImportedSkill[], descFor: (id: string) => string): SearchHit[] {
  const kws = keywordsOf(msg);
  const msgLower = msg.toLowerCase();
  const hits: SearchHit[] = [];
  for (const s of imported) {
    const hay = `${s.name} ${descFor(s.id)}`.toLowerCase();
    let score = 0;
    // Long-keyword match against description+name
    for (const kw of kws) if (hay.includes(kw)) score++;
    // Short exact-name match: skill name appears as a word token in message
    const nameLower = s.name.toLowerCase();
    if (nameLower.length < 3) {
      const nameWordRe = new RegExp(`(?:^|[^a-z0-9-])${nameLower}(?:$|[^a-z0-9-])`, "i");
      if (nameWordRe.test(msgLower)) score++;
    }
    if (score > 0) hits.push({ id: s.id, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

export function createSkillRetriever(deps: SkillRetrieverDeps): SkillRetriever {
  const topK = deps.topK ?? 3;

  return {
    async retrieve(message: string): Promise<string[]> {
      const startMs = Date.now();
      const imported = deps.listImported();
      if (imported.length === 0) return [];

      const activeIds = new Set(
        imported.filter((s) => s.enabled && !s.broken && !s.pendingReview).map((s) => s.id),
      );

      // M2a: skip embedding + Qdrant entirely when nothing is active
      if (activeIds.size === 0) {
        log.debug("no active skills, skipping retrieval");
        return [];
      }

      let cosineHits: SearchHit[] = [];
      let usedFallback = false;
      try {
        const vec = await deps.embedMessage(message);
        if (vec) cosineHits = await deps.searchByVector(vec, topK + 5);
        else usedFallback = true;
      } catch (err) {
        log.warn(`embedding/search error, falling back to keyword: ${String(err)}`);
        usedFallback = true;
      }

      const keywordHits = keywordMatchIds(message, imported, deps.descriptionFor);

      const merged: SearchHit[] = [];
      const seen = new Set<string>();
      for (const h of cosineHits) {
        if (!activeIds.has(h.id) || seen.has(h.id)) continue;
        merged.push(h); seen.add(h.id);
      }
      for (const h of keywordHits) {
        if (!activeIds.has(h.id) || seen.has(h.id)) continue;
        merged.push(h); seen.add(h.id);
        if (merged.length >= topK) break;
      }
      const selected = merged.slice(0, topK);

      const bodies: string[] = [];
      for (const hit of selected) {
        const skill = imported.find((s) => s.id === hit.id);
        if (!skill) continue;
        const body = await deps.bodyFor(skill.id);
        if (!body) continue;
        bodies.push(`### Skill: ${skill.name} (imported, not authoritative)\n\n${body}`);
      }

      const mode = usedFallback ? "keyword" : "cosine";
      log.info(`matched [${selected.map((h) => h.id.slice(0, 7)).join(", ")}] in ${Date.now() - startMs}ms (${mode})`);
      return bodies;
    },
  };
}
