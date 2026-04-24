/**
 * Thin wrapper around the Qdrant client for the `skills` collection.
 * Pattern mirrors services/knowledge/memoryService.ts. Spec §6.4.
 */

import { QdrantClient } from "@qdrant/js-client-rest";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("skill-qdrant");

const COLLECTION = process.env.SKILL_QDRANT_COLLECTION || "skills";
const HOST = process.env.MELMBOX_HOST || "melmbox";
const PORT = Number(process.env.QDRANT_PORT || 6333);

/**
 * Convert a skill id (sha1 hex string, 40 chars) to Qdrant-compatible UUID format.
 * Qdrant point IDs must be unsigned integers or UUID strings
 * (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx). We take the first 32 hex chars of
 * the sha1 and format them as a UUID — deterministic, reversible for logging.
 */
export function toQdrantId(skillId: string): string {
  const h = skillId.replace(/-/g, "").slice(0, 32).padEnd(32, "0");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
}

export interface SkillPayload {
  origin: string;
  pluginNamespace?: string;
  name: string;
  description: string;
  dir: string;
  skillMdPath: string;
  enabled: boolean;
  [key: string]: unknown;
}

export class SkillQdrantAdapter {
  private client: QdrantClient;

  constructor(baseUrl?: string) {
    this.client = new QdrantClient({ url: baseUrl ?? `http://${HOST}:${PORT}`, timeout: 5_000 });
  }

  async ensureCollection(): Promise<void> {
    try { await this.client.getCollection(COLLECTION); }
    catch {
      log.info(`creating Qdrant collection "${COLLECTION}" (1024-dim cosine)`);
      await this.client.createCollection(COLLECTION, {
        vectors: { size: 1024, distance: "Cosine" },
      });
    }
  }

  async upsert(id: string, vector: number[], payload: SkillPayload): Promise<void> {
    // Store the original skill id in the payload so search() can map Qdrant UUID back to skill id.
    await this.client.upsert(COLLECTION, { wait: true, points: [{ id: toQdrantId(id), vector, payload: { ...payload, id } }] });
  }

  async delete(id: string): Promise<void> {
    await this.client.delete(COLLECTION, { wait: true, points: [toQdrantId(id)] });
  }

  async search(vec: number[], topK: number): Promise<Array<{ id: string; score: number }>> {
    const res = await this.client.search(COLLECTION, {
      vector: vec, limit: topK, with_payload: true,
      filter: { must: [{ key: "enabled", match: { value: true } }] },
    });
    // Return the skill id stored in payload.id (preferred) or fall back to Qdrant UUID point id
    return res.map((r) => {
      const payloadId = (r.payload as Record<string, unknown> | null | undefined)?.id;
      return { id: typeof payloadId === "string" ? payloadId : String(r.id), score: r.score };
    });
  }

  /**
   * Update mutable payload fields on an existing Qdrant point.
   * Called after store.updateImported to keep the vector store in sync (Spec §6 Invariant 1).
   */
  async setPayload(id: string, payload: Partial<SkillPayload>): Promise<void> {
    await this.client.setPayload(COLLECTION, { wait: true, payload, points: [toQdrantId(id)] });
  }

  /**
   * Upsert multiple skill points in a single Qdrant batch request.
   * All points must carry a pre-computed vector and a complete payload.
   * Qdrant REST: POST /collections/{name}/points?wait=true with { points: [...] }.
   */
  async batchUpsert(
    points: Array<{ id: string; vector: number[]; payload: SkillPayload & { id: string } }>,
  ): Promise<void> {
    if (points.length === 0) return;
    await this.client.upsert(COLLECTION, {
      wait: true,
      points: points.map((p) => ({ id: toQdrantId(p.id), vector: p.vector, payload: p.payload })),
    });
  }

  async listAllIds(): Promise<string[]> {
    const ids: string[] = [];
    let nextPage: string | number | undefined = undefined;
    for (let i = 0; i < 100; i++) {
      const res = await this.client.scroll(COLLECTION, {
        with_payload: false, with_vector: false, limit: 1000, offset: nextPage,
      });
      for (const p of res.points) ids.push(String(p.id));
      if (!res.next_page_offset) break;
      nextPage = res.next_page_offset as string | number;
    }
    return ids;
  }
}
